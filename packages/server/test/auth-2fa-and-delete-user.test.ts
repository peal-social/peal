import * as ObjectHost from "@alchemy.run/effect-cluster/ObjectHost";
import { BunHttpServer } from "@effect/platform-bun";
import { describe, expect, it } from "@effect/vitest";
import { ErasureDeliveryFailed } from "@peal/domain";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as NetAddress from "effect/net/NetAddress";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { chosenPasswordIdentifier } from "../src/auth/EmailConfirmation.ts";
import {
  PealBetterAuth,
  PealBetterAuthLive,
  recordUserCleanup,
  sha256Base64UrlUnpadded,
} from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
  sha256Hex,
} from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { PostHogService, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import {
  ErasureCascadeLive,
  eraseWorkspaceCascade,
  runUserCleanupOnce,
} from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"];

const SessionResponseSchema = Schema.Struct({
  authenticated: Schema.Boolean,
  user: Schema.NullOr(
    Schema.Struct({
      email: Schema.String,
      emailVerified: Schema.Boolean,
      id: Schema.String,
      name: Schema.String,
      twoFactorEnabled: Schema.Boolean,
    }),
  ),
  workspaces: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      role: Schema.String,
    }),
  ),
});

const SignUpResponseSchema = Schema.Struct({
  token: Schema.NullOr(Schema.String),
  user: Schema.Struct({
    email: Schema.String,
    id: Schema.String,
    name: Schema.String,
  }),
});

const EnableTwoFactorResponseSchema = Schema.Struct({
  backupCodes: Schema.Array(Schema.String),
  totpURI: Schema.String,
});

const TwoFactorRedirectResponseSchema = Schema.Struct({
  twoFactorRedirect: Schema.Boolean,
});

const DeleteUserSuccessSchema = Schema.Struct({
  message: Schema.String,
  success: Schema.Boolean,
});

const ErrorBodySchema = Schema.Struct({
  code: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
});

const decodeResponseJson = <S extends Schema.Decoder<unknown, never>>(
  response: Response,
  schema: S,
): Effect.Effect<S["Type"]> =>
  Effect.promise(() => response.json()).pipe(Effect.map(Schema.decodeUnknownSync(schema)));

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

const decodeBase32 = (input: string): Uint8Array => {
  const cleaned = input.toUpperCase().replace(/=+$/u, "").replace(/\s+/gu, "");
  let bits = 0;
  let value = 0;
  const output: number[] = [];

  for (const ch of cleaned) {
    const index = BASE32_ALPHABET.indexOf(ch);
    if (index === -1) {
      throw new Error(`Invalid Base32 character: ${ch}`);
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      output.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return new Uint8Array(output);
};

/**
 * Standard RFC 6238 6-digit HMAC-SHA1 TOTP code generator from an `otpauth://totp/...` URI.
 */
const generateTotpCodeFromUri = async (totpUri: string, nowMs = Date.now()): Promise<string> => {
  const parsed = new URL(totpUri);
  const secret = parsed.searchParams.get("secret");
  if (secret === null || secret.length === 0) {
    throw new Error("TOTP URI missing secret parameter");
  }
  const period = Number(parsed.searchParams.get("period") ?? "30");
  const digits = Number(parsed.searchParams.get("digits") ?? "6");
  const counter = Math.floor(nowMs / 1000 / period);

  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  view.setUint32(0, Math.floor(counter / 0x1_0000_0000), false);
  view.setUint32(4, counter >>> 0, false);

  const rawKeyBytes = decodeBase32(secret);
  const keyBuf = new ArrayBuffer(rawKeyBytes.byteLength);
  new Uint8Array(keyBuf).set(rawKeyBytes);

  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    keyBuf,
    { hash: "SHA-1", name: "HMAC" },
    false,
    ["sign"],
  );
  const hmac = new Uint8Array(await globalThis.crypto.subtle.sign("HMAC", cryptoKey, counterBuf));
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f;
  const binary =
    (((hmac[offset] ?? 0) & 0x7f) << 24) |
    (((hmac[offset + 1] ?? 0) & 0xff) << 16) |
    (((hmac[offset + 2] ?? 0) & 0xff) << 8) |
    ((hmac[offset + 3] ?? 0) & 0xff);

  return String(binary % 10 ** digits).padStart(digits, "0");
};

/**
 * Strict RFC 6265 browser cookie jar simulator:
 * - Reads ONLY `res.headers.getSetCookie()` (matching Chromium's per-header parsing)
 * - Splits each `Set-Cookie` header ONLY on `;` (so comma-joined cookies would drop trailing cookies)
 * - Deletes cookies when `Max-Age <= 0` or `Expires` is in the past
 */
class Rfc6265CookieJar {
  private readonly cookies = new Map<string, string>();

  applyResponse(response: Response): readonly string[] {
    const rawHeaders = response.headers.getSetCookie();
    for (const header of rawHeaders) {
      const segments = header.split(";").map((part) => part.trim());
      const first = segments[0] ?? "";
      const eqIdx = first.indexOf("=");
      if (eqIdx <= 0) {
        continue;
      }

      const name = first.slice(0, eqIdx).trim();
      const value = first.slice(eqIdx + 1).trim();
      let expired = false;

      for (let index = 1; index < segments.length; index += 1) {
        const attr = segments[index] ?? "";
        const attrEq = attr.indexOf("=");
        const attrKey = (attrEq === -1 ? attr : attr.slice(0, attrEq)).trim().toLowerCase();
        const attrVal = attrEq === -1 ? "" : attr.slice(attrEq + 1).trim();

        if (attrKey === "max-age") {
          const parsedMaxAge = Number.parseInt(attrVal, 10);
          if (Number.isFinite(parsedMaxAge) && parsedMaxAge <= 0) {
            expired = true;
          }
        } else if (attrKey === "expires") {
          const parsedDate = Date.parse(attrVal);
          if (Number.isFinite(parsedDate) && parsedDate <= Date.now()) {
            expired = true;
          }
        }
      }

      if (expired || value.length === 0) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }

    return rawHeaders;
  }

  has(name: string): boolean {
    return this.cookies.has(name);
  }

  toHeader(): string {
    return Array.from(this.cookies.entries(), ([name, value]) => `${name}=${value}`).join("; ");
  }
}

const buildMemoryAppLayer = (input: {
  readonly apiUrl: string;
  readonly appUrl: string;
  readonly githubClientId?: Option.Option<string>;
  readonly githubClientSecret?: Option.Option<Redacted.Redacted<string>>;
  readonly googleClientId?: Option.Option<string>;
  readonly googleClientSecret?: Option.Option<Redacted.Redacted<string>>;
  readonly posthogLayer?: Layer.Layer<PostHogService>;
  readonly storeLayer?: Layer.Layer<OperationalStore>;
}) => {
  const config = ServerConfigTest({
    apiUrl: input.apiUrl,
    appUrl: input.appUrl,
    billingEnabled: false,
    ...(input.githubClientId !== undefined ? { githubClientId: input.githubClientId } : {}),
    ...(input.githubClientSecret !== undefined
      ? { githubClientSecret: input.githubClientSecret }
      : {}),
    ...(input.googleClientId !== undefined ? { googleClientId: input.googleClientId } : {}),
    ...(input.googleClientSecret !== undefined
      ? { googleClientSecret: input.googleClientSecret }
      : {}),
  });
  const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
  const runtimeHarness = makePealRuntimeInMemory();
  const payments = makePaymentProviderMemory();
  const adExec = makeAdExecutorMemory();

  const baseInfra = Layer.mergeAll(
    config,
    fakeHttp,
    input.storeLayer ?? OperationalStoreMemory,
    MailerMemory,
    input.posthogLayer ?? PostHogServiceMemory,
    MediaStorageMemory,
    SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
    AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
  );
  const authAndVault = Layer.mergeAll(
    PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
    TokenVaultLive.pipe(Layer.provide(baseInfra)),
  );
  const fullInfra = Layer.mergeAll(
    baseInfra,
    authAndVault,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
    AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    payments.layer,
    PublishDispatcherLive,
    adExec.layer,
  ).pipe(Layer.provide(fullInfra));

  return Layer.mergeAll(fullInfra, externals, runtimeHarness.layer.pipe(Layer.provide(externals)));
};

describe("EnterpriseRoutes multi-cookie Set-Cookie & Better Auth 2FA HTTP lifecycle", () => {
  it.live(
    "emits separate Set-Cookie headers across split-origin CORS and completes TOTP + backup-code 2FA login",
    () =>
      Effect.gen(function* () {
        // Cross-site HTTPS origins exercise `SameSite=None; Secure` + `__Secure-` cookie prefix
        // AND GlobalSecurityAndAuditMiddleware CORS header attachment.
        const apiUrl = "https://api.peal-auth.example";
        const appUrl = "https://app.peal-ui.other";
        const appLayer = buildMemoryAppLayer({ apiUrl, appUrl });
        const sharedContext = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedContext);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const jar = new Rfc6265CookieJar();
        const send = (path: string, init?: { readonly body?: unknown; readonly method?: string }) =>
          Effect.promise(async () => {
            const reqHeaders = new globalThis.Headers({ origin: appUrl });
            const cookieHeader = jar.toHeader();
            if (cookieHeader.length > 0) {
              reqHeaders.set("cookie", cookieHeader);
            }
            if (init?.body !== undefined) {
              reqHeaders.set("content-type", "application/json");
            }

            return await handler(
              new Request(`${apiUrl}${path}`, {
                ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
                headers: reqHeaders,
                method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
              }),
            );
          });

        const readSession = () =>
          Effect.gen(function* () {
            const response = yield* send("/api/session");
            return yield* decodeResponseJson(response, SessionResponseSchema);
          });

        const email = "twofactor@peal.example";
        const password = "StrongPassword!2FA2026";

        // 1. Sign up
        const signUpRes = yield* send("/api/auth/sign-up/email", {
          body: { email, name: "TOTP Tester", password },
        });
        expect(signUpRes.status).toBe(200);
        expect(signUpRes.headers.get("access-control-allow-origin")).toBe(appUrl);
        expect(signUpRes.headers.get("access-control-allow-credentials")).toBe("true");
        const signUpCookies = jar.applyResponse(signUpRes);
        expect(signUpCookies.length).toBeGreaterThanOrEqual(1);
        expect(
          signUpCookies.some((cookie) => cookie.includes("__Secure-better-auth.session_token=")),
        ).toBe(true);
        expect(
          signUpCookies.some(
            (cookie) => cookie.includes("SameSite=None") && cookie.includes("Secure"),
          ),
        ).toBe(true);

        const signUpBody = yield* decodeResponseJson(signUpRes, SignUpResponseSchema);
        expect(signUpBody.user.email).toBe(email);

        // 2. Enroll TOTP 2FA
        const enableRes = yield* send("/api/auth/two-factor/enable", {
          body: { password },
        });
        expect(enableRes.status).toBe(200);
        jar.applyResponse(enableRes);
        const enableBody = yield* decodeResponseJson(enableRes, EnableTwoFactorResponseSchema);
        expect(enableBody.totpURI.startsWith("otpauth://totp/")).toBe(true);
        expect(enableBody.backupCodes.length).toBeGreaterThanOrEqual(1);

        // 3. Verify TOTP during enrollment
        const enrollCode = yield* Effect.promise(() => generateTotpCodeFromUri(enableBody.totpURI));
        const verifyEnrollRes = yield* send("/api/auth/two-factor/verify-totp", {
          body: { code: enrollCode },
        });
        expect(verifyEnrollRes.status).toBe(200);
        jar.applyResponse(verifyEnrollRes);

        const sessionAfterEnroll = yield* readSession();
        expect(sessionAfterEnroll.authenticated).toBe(true);
        expect(sessionAfterEnroll.user?.twoFactorEnabled).toBe(true);

        // 4. Sign out — verify multiple expired cookies are separate Set-Cookie headers
        const signOutRes = yield* send("/api/auth/sign-out", { body: {} });
        expect(signOutRes.status).toBe(200);
        const signOutCookies = jar.applyResponse(signOutRes);
        expect(signOutCookies.length).toBeGreaterThanOrEqual(2);
        for (const cookie of signOutCookies) {
          expect(cookie).toContain("Max-Age=0");
          expect(cookie).toContain("HttpOnly");
          expect(cookie).toContain("Secure");
          expect(cookie).toContain("SameSite=None");
          expect(cookie).toContain("Path=/");
        }

        const sessionAfterSignOut = yield* readSession();
        expect(sessionAfterSignOut.authenticated).toBe(false);

        // 5. Sign in with password — Better Auth expires session cookies AND sets two_factor cookie.
        // Before the fix, appendHeader comma-joined these into a single Set-Cookie header so Chromium dropped two_factor.
        const signInRes = yield* send("/api/auth/sign-in/email", {
          body: { email, password },
        });
        expect(signInRes.status).toBe(200);
        expect(signInRes.headers.get("access-control-allow-origin")).toBe(appUrl);
        expect(signInRes.headers.get("access-control-allow-credentials")).toBe("true");

        const signInSetCookies = jar.applyResponse(signInRes);
        expect(signInSetCookies.length).toBeGreaterThanOrEqual(3);
        const twoFactorHeader = signInSetCookies.find((entry) =>
          entry.startsWith("__Secure-better-auth.two_factor="),
        );
        const expiredSessionTokenHeader = signInSetCookies.find((entry) =>
          entry.startsWith("__Secure-better-auth.session_token="),
        );
        const expiredSessionDataHeader = signInSetCookies.find((entry) =>
          entry.startsWith("__Secure-better-auth.session_data="),
        );
        expect(twoFactorHeader).toBeDefined();
        expect(expiredSessionTokenHeader).toBeDefined();
        expect(expiredSessionDataHeader).toBeDefined();
        expect(expiredSessionTokenHeader).toContain("Max-Age=0");
        expect(expiredSessionDataHeader).toContain("Max-Age=0");
        expect(twoFactorHeader).toContain("HttpOnly");
        expect(twoFactorHeader).toContain("Secure");
        expect(twoFactorHeader).toContain("SameSite=None");
        expect(twoFactorHeader).toContain("Path=/");
        expect(jar.has("__Secure-better-auth.two_factor")).toBe(true);
        expect(jar.has("__Secure-better-auth.session_token")).toBe(false);

        const signInBody = yield* decodeResponseJson(signInRes, TwoFactorRedirectResponseSchema);
        expect(signInBody.twoFactorRedirect).toBe(true);

        // Must NOT be authenticated or allow account deletion before completing the second factor
        const sessionPending2fa = yield* readSession();
        expect(sessionPending2fa.authenticated).toBe(false);

        const deletePending2faRes = yield* send("/api/auth/delete-user", {
          body: { password },
        });
        expect(deletePending2faRes.status).toBe(401);

        // 6. Complete 2FA login via TOTP using ONLY cookies stored by the strict RFC 6265 jar
        const loginTotpCode = yield* Effect.promise(() =>
          generateTotpCodeFromUri(enableBody.totpURI),
        );
        const verifyLoginRes = yield* send("/api/auth/two-factor/verify-totp", {
          body: { code: loginTotpCode },
        });
        expect(verifyLoginRes.status).toBe(200);
        const verifyLoginCookies = jar.applyResponse(verifyLoginRes);
        expect(verifyLoginCookies.length).toBeGreaterThanOrEqual(2);
        expect(
          verifyLoginCookies.some((cookie) =>
            cookie.startsWith("__Secure-better-auth.session_token="),
          ),
        ).toBe(true);
        expect(
          verifyLoginCookies.some(
            (cookie) =>
              cookie.startsWith("__Secure-better-auth.two_factor=") && cookie.includes("Max-Age=0"),
          ),
        ).toBe(true);
        expect(jar.has("__Secure-better-auth.session_token")).toBe(true);
        expect(jar.has("__Secure-better-auth.two_factor")).toBe(false);

        const sessionAfterTotp = yield* readSession();
        expect(sessionAfterTotp.authenticated).toBe(true);
        expect(sessionAfterTotp.user?.email).toBe(email);
        expect(sessionAfterTotp.user?.twoFactorEnabled).toBe(true);

        // 7. Sign out and verify backup-code 2FA login works end to end as well
        const signOut2Res = yield* send("/api/auth/sign-out", { body: {} });
        expect(signOut2Res.status).toBe(200);
        jar.applyResponse(signOut2Res);

        const signIn2Res = yield* send("/api/auth/sign-in/email", {
          body: { email, password },
        });
        expect(signIn2Res.status).toBe(200);
        const signIn2Cookies = jar.applyResponse(signIn2Res);
        expect(
          signIn2Cookies.some((entry) => entry.startsWith("__Secure-better-auth.two_factor=")),
        ).toBe(true);

        const backupCode = enableBody.backupCodes[0];
        expect(backupCode).toBeDefined();
        const verifyBackupRes = yield* send("/api/auth/two-factor/verify-backup-code", {
          body: { code: backupCode, trustDevice: true },
        });
        expect(verifyBackupRes.status).toBe(200);
        const verifyBackupCookies = jar.applyResponse(verifyBackupRes);
        expect(
          verifyBackupCookies.some((entry) =>
            entry.startsWith("__Secure-better-auth.session_token="),
          ),
        ).toBe(true);
        expect(
          verifyBackupCookies.some((entry) =>
            entry.startsWith("__Secure-better-auth.trust_device="),
          ),
        ).toBe(true);
        expect(
          verifyBackupCookies.some(
            (entry) =>
              entry.startsWith("__Secure-better-auth.two_factor=") && entry.includes("Max-Age=0"),
          ),
        ).toBe(true);
        expect(jar.has("__Secure-better-auth.trust_device")).toBe(true);

        const sessionAfterBackup = yield* readSession();
        expect(sessionAfterBackup.authenticated).toBe(true);
        expect(sessionAfterBackup.user?.email).toBe(email);
        expect(sessionAfterBackup.user?.twoFactorEnabled).toBe(true);

        // 8. Sign out and sign back in using the persisted trust_device cookie (skips 2FA prompt)
        const signOut3Res = yield* send("/api/auth/sign-out", { body: {} });
        expect(signOut3Res.status).toBe(200);
        jar.applyResponse(signOut3Res);
        expect(jar.has("__Secure-better-auth.trust_device")).toBe(true);

        const trustedSignInRes = yield* send("/api/auth/sign-in/email", {
          body: { email, password },
        });
        expect(trustedSignInRes.status).toBe(200);
        const trustedCookies = jar.applyResponse(trustedSignInRes);
        expect(
          trustedCookies.some((entry) => entry.startsWith("__Secure-better-auth.session_token=")),
        ).toBe(true);
        expect(
          trustedCookies.some((entry) => entry.startsWith("__Secure-better-auth.trust_device=")),
        ).toBe(true);
        const sessionAfterTrusted = yield* readSession();
        expect(sessionAfterTrusted.authenticated).toBe(true);
        expect(sessionAfterTrusted.user?.email).toBe(email);
      }),
  );

  it.live("preserves separate Set-Cookie headers over live TCP BunHttpServer", () =>
    Effect.gen(function* () {
      const bunServerContext = yield* Layer.build(
        BunHttpServer.layer({ hostname: "127.0.0.1", port: 0 }),
      );
      const server = yield* Effect.provide(HttpServer.HttpServer, bunServerContext);
      if (!NetAddress.isInetAddress(server.address)) {
        throw new Error(`Expected InetAddress, got ${server.address._tag}`);
      }
      const apiUrl = `http://127.0.0.1:${String(server.address.port)}`;
      const appUrl = "http://localhost:5173";

      const appLayer = buildMemoryAppLayer({ apiUrl, appUrl });
      const runtimeContext = yield* Layer.build(appLayer);
      const servedLayer = HttpRouter.serve(PealFullServerRoutes, {
        disableListenLog: true,
        disableLogger: true,
      }).pipe(
        Layer.provide(Layer.succeedContext(runtimeContext)),
        Layer.provide(Layer.succeedContext(bunServerContext)),
      );
      yield* Layer.build(servedLayer);

      const jar = new Rfc6265CookieJar();
      const liveFetch = (
        path: string,
        init?: { readonly body?: unknown; readonly method?: string },
      ) =>
        Effect.promise(async () => {
          const headers = new globalThis.Headers({ origin: appUrl });
          const cookieHeader = jar.toHeader();
          if (cookieHeader.length > 0) {
            headers.set("cookie", cookieHeader);
          }
          if (init?.body !== undefined) {
            headers.set("content-type", "application/json");
          }

          return await globalThis.fetch(`${apiUrl}${path}`, {
            ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
            headers,
            method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
          });
        });

      const email = "wire-2fa@peal.example";
      const password = "WirePassword!2026";

      const signUpRes = yield* liveFetch("/api/auth/sign-up/email", {
        body: { email, name: "Wire Tester", password },
      });
      expect(signUpRes.status).toBe(200);
      jar.applyResponse(signUpRes);

      const enableRes = yield* liveFetch("/api/auth/two-factor/enable", {
        body: { password },
      });
      expect(enableRes.status).toBe(200);
      jar.applyResponse(enableRes);
      const enableBody = yield* decodeResponseJson(enableRes, EnableTwoFactorResponseSchema);

      const code1 = yield* Effect.promise(() => generateTotpCodeFromUri(enableBody.totpURI));
      const verifyEnrollRes = yield* liveFetch("/api/auth/two-factor/verify-totp", {
        body: { code: code1 },
      });
      expect(verifyEnrollRes.status).toBe(200);
      jar.applyResponse(verifyEnrollRes);

      const signOutRes = yield* liveFetch("/api/auth/sign-out", { body: {} });
      expect(signOutRes.status).toBe(200);
      jar.applyResponse(signOutRes);

      const signInRes = yield* liveFetch("/api/auth/sign-in/email", {
        body: { email, password },
      });
      expect(signInRes.status).toBe(200);
      expect(signInRes.headers.get("access-control-allow-origin")).toBe(appUrl);
      const wireCookies = jar.applyResponse(signInRes);
      expect(wireCookies.length).toBeGreaterThanOrEqual(3);
      expect(wireCookies.some((cookie) => cookie.startsWith("better-auth.two_factor="))).toBe(true);
      expect(
        wireCookies.some(
          (cookie) =>
            cookie.startsWith("better-auth.session_token=") && cookie.includes("Max-Age=0"),
        ),
      ).toBe(true);

      const code2 = yield* Effect.promise(() => generateTotpCodeFromUri(enableBody.totpURI));
      const verifyLoginRes = yield* liveFetch("/api/auth/two-factor/verify-totp", {
        body: { code: code2 },
      });
      expect(verifyLoginRes.status).toBe(200);
      jar.applyResponse(verifyLoginRes);

      const sessionRes = yield* liveFetch("/api/session");
      expect(sessionRes.status).toBe(200);
      const sessionBody = yield* decodeResponseJson(sessionRes, SessionResponseSchema);
      expect(sessionBody.authenticated).toBe(true);
      expect(sessionBody.user?.email).toBe(email);
      expect(sessionBody.user?.twoFactorEnabled).toBe(true);
    }),
  );
});

describe("POST /api/auth/delete-user account deletion & security invariants", () => {
  it.live(
    "validates password, protects shared workspaces from sole-owner orphaning, invalidates session, and cleans OperationalStore memberships & API keys",
    () =>
      Effect.gen(function* () {
        const apiUrl = "https://api.peal.example";
        const appUrl = "https://app.peal.example";
        const appLayer = buildMemoryAppLayer({ apiUrl, appUrl });
        const sharedContext = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedContext);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const callAuth = (
          jar: Rfc6265CookieJar | null,
          path: string,
          init?: {
            readonly body?: unknown;
            readonly extraHeaders?: Record<string, string>;
            readonly method?: string;
          },
        ) =>
          Effect.promise(async () => {
            const headers = new globalThis.Headers({ origin: appUrl, ...init?.extraHeaders });
            const cookieHeader = jar?.toHeader() ?? "";
            if (cookieHeader.length > 0) {
              headers.set("cookie", cookieHeader);
            }
            if (init?.body !== undefined) {
              headers.set("content-type", "application/json");
            }

            return await handler(
              new Request(`${apiUrl}${path}`, {
                ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
                headers,
                method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
              }),
            );
          });

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const authService = yield* AuthService;
          const betterAuth = yield* PealBetterAuth;

          // 1. Unauthenticated request must fail with 401
          const unauthRes = yield* callAuth(null, "/api/auth/delete-user", {
            body: { password: "SomePassword!123" },
          });
          expect(unauthRes.status).toBe(401);

          // 2. Sign up Alice & Bob
          const aliceJar = new Rfc6265CookieJar();
          const alicePassword = "AlicePassword!2026";
          const aliceSignUpRes = yield* callAuth(aliceJar, "/api/auth/sign-up/email", {
            body: { email: "alice@peal.example", name: "Alice Owner", password: alicePassword },
          });
          expect(aliceSignUpRes.status).toBe(200);
          aliceJar.applyResponse(aliceSignUpRes);
          const aliceSignUpBody = yield* decodeResponseJson(aliceSignUpRes, SignUpResponseSchema);
          const alice = aliceSignUpBody.user;
          const aliceOriginalCookieHeader = aliceJar.toHeader();

          const bobJar = new Rfc6265CookieJar();
          const bobSignUpRes = yield* callAuth(bobJar, "/api/auth/sign-up/email", {
            body: { email: "bob@peal.example", name: "Bob Teammate", password: "BobPassword!2026" },
          });
          expect(bobSignUpRes.status).toBe(200);
          bobJar.applyResponse(bobSignUpRes);
          const bobSignUpBody = yield* decodeResponseJson(bobSignUpRes, SignUpResponseSchema);
          const bob = bobSignUpBody.user;

          // 3. Seed memberships & API keys across a shared workspace (`ws_shared`) and solo workspace (`ws_solo`)
          yield* store.upsertMembership({
            email: alice.email,
            mfaEnabled: false,
            name: alice.name,
            role: "owner",
            userId: alice.id,
            workspaceId: "ws_shared",
          });
          yield* store.upsertMembership({
            email: bob.email,
            mfaEnabled: false,
            name: bob.name,
            role: "editor",
            userId: bob.id,
            workspaceId: "ws_shared",
          });
          yield* store.upsertMembership({
            email: alice.email,
            mfaEnabled: false,
            name: alice.name,
            role: "owner",
            userId: alice.id,
            workspaceId: "ws_solo",
          });

          const aliceRawKey = "peal_sk_alice_secret_token_value";
          const aliceKeyHash = yield* sha256Hex(aliceRawKey);
          yield* store.saveApiKey({
            createdAtIso: "2026-12-17T00:00:00.000Z",
            id: "key_alice_shared",
            lastUsedAtIso: null,
            name: "Alice Shared Key",
            prefix: "peal_sk_alic",
            revoked: false,
            role: "owner",
            scopes: ["workspace:read", "workspace:write"],
            secretHash: aliceKeyHash,
            userId: alice.id,
            workspaceId: "ws_shared",
          });

          const bobRawKey = "peal_sk_bob_secret_token_value";
          const bobKeyHash = yield* sha256Hex(bobRawKey);
          yield* store.saveApiKey({
            createdAtIso: "2026-12-17T00:00:00.000Z",
            id: "key_bob_shared",
            lastUsedAtIso: null,
            name: "Bob Shared Key",
            prefix: "peal_sk_bob_",
            revoked: false,
            role: "editor",
            scopes: ["workspace:read"],
            secretHash: bobKeyHash,
            userId: bob.id,
            workspaceId: "ws_shared",
          });

          // Seed an OAuth access token for Alice to verify Better Auth plugin token cleanup on deletion
          const registeredClient = yield* betterAuth.registerOAuthApp({
            name: "Alice Cleanup Test Client",
            redirectUri: "https://client.peal.example/callback",
            scopes: ["workspace:read"],
          });
          const aliceOAuthRawToken = "peal_oauth_alice_token_12345";
          const aliceOAuthHash = yield* sha256Base64UrlUnpadded(aliceOAuthRawToken);
          yield* Effect.promise(async () => {
            const context = await betterAuth.auth.$context;
            const grantedAt = new Date();
            await context.adapter.create({
              data: {
                clientId: registeredClient.clientId,
                createdAt: grantedAt,
                referenceId: "ws_shared",
                scopes: ["workspace:read"],
                updatedAt: grantedAt,
                userId: alice.id,
              },
              model: "oauthConsent",
            });
            await context.adapter.create({
              data: {
                clientId: registeredClient.clientId,
                createdAt: grantedAt,
                expiresAt: new Date(Date.now() + 3_600_000),
                referenceId: "ws_shared",
                resources: [`${apiUrl}/api/mcp`],
                scopes: ["workspace:read"],
                token: aliceOAuthHash,
                userId: alice.id,
              },
              model: "oauthAccessToken",
            });
          });
          const oauthBeforeDelete = yield* betterAuth.verifyOAuthBearer(aliceOAuthRawToken);
          expect(oauthBeforeDelete.active).toBe(true);

          // Also enroll TOTP 2FA on Alice so we verify `twoFactor` cleanup on deletion
          const alice2faEnableRes = yield* callAuth(aliceJar, "/api/auth/two-factor/enable", {
            body: { password: alicePassword },
          });
          expect(alice2faEnableRes.status).toBe(200);
          const alice2faBody = yield* decodeResponseJson(
            alice2faEnableRes,
            EnableTwoFactorResponseSchema,
          );
          const aliceTotp = yield* Effect.promise(() =>
            generateTotpCodeFromUri(alice2faBody.totpURI),
          );
          const alice2faVerifyRes = yield* callAuth(aliceJar, "/api/auth/two-factor/verify-totp", {
            body: { code: aliceTotp },
          });
          expect(alice2faVerifyRes.status).toBe(200);
          aliceJar.applyResponse(alice2faVerifyRes);

          // Open a second concurrent session for Alice (simulating a second browser/device)
          // to verify account deletion invalidates ALL sessions, not only the calling cookie.
          const aliceSecondJar = new Rfc6265CookieJar();
          const secondSignInRes = yield* callAuth(aliceSecondJar, "/api/auth/sign-in/email", {
            body: { email: alice.email, password: alicePassword },
          });
          expect(secondSignInRes.status).toBe(200);
          aliceSecondJar.applyResponse(secondSignInRes);
          const secondTotp = yield* Effect.promise(() =>
            generateTotpCodeFromUri(alice2faBody.totpURI),
          );
          const secondVerifyRes = yield* callAuth(
            aliceSecondJar,
            "/api/auth/two-factor/verify-totp",
            { body: { code: secondTotp } },
          );
          expect(secondVerifyRes.status).toBe(200);
          aliceSecondJar.applyResponse(secondVerifyRes);
          const aliceSecondCookieHeader = aliceSecondJar.toHeader();

          // Register SAML providers owned by Alice on BOTH `ws_shared` and `ws_solo`:
          // - `ws_shared` SAML must survive Alice's deletion by transferring ownership to co-owner Bob
          // - `ws_solo` SAML has no surviving owner and must be cleaned up when Alice deletes
          const sharedSamlProviderId = "saml_ws_shared_owner_transfer";
          const soloSamlProviderId = "saml_ws_solo_cleanup";
          yield* betterAuth.registerSamlProvider({
            acsUrl: `${apiUrl}/api/auth/sso/saml2/callback/${sharedSamlProviderId}`,
            certificate: "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----",
            domain: "shared-corp.peal.example",
            domainVerified: true,
            entityId: `${apiUrl}/saml/ws_shared`,
            entryPoint: "https://idp.shared-corp.peal.example/sso",
            issuer: "https://idp.shared-corp.peal.example",
            ownerUserId: alice.id,
            providerId: sharedSamlProviderId,
            workspaceId: "ws_shared",
          });
          yield* betterAuth.registerSamlProvider({
            acsUrl: `${apiUrl}/api/auth/sso/saml2/callback/${soloSamlProviderId}`,
            certificate: "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----",
            domain: "solo-corp.peal.example",
            domainVerified: true,
            entityId: `${apiUrl}/saml/ws_solo`,
            entryPoint: "https://idp.solo-corp.peal.example/sso",
            issuer: "https://idp.solo-corp.peal.example",
            ownerUserId: alice.id,
            providerId: soloSamlProviderId,
            workspaceId: "ws_solo",
          });

          // 3b. Cross-origin CSRF attempt MUST be blocked with 403 before mutating anything
          const csrfDeleteRes = yield* callAuth(aliceJar, "/api/auth/delete-user", {
            body: { password: alicePassword },
            extraHeaders: { origin: "https://evil.attacker" },
          });
          expect(csrfDeleteRes.status).toBe(403);

          // 4. API key Bearer auth must NEVER be allowed to delete a human account
          const apiKeyDeleteRes = yield* callAuth(null, "/api/auth/delete-user", {
            body: { password: alicePassword },
            extraHeaders: { authorization: `Bearer ${aliceRawKey}` },
          });
          expect(apiKeyDeleteRes.status).toBe(401);

          // 5. Wrong password MUST fail (400) and leave user, session, memberships, and API keys intact
          const wrongPasswordRes = yield* callAuth(aliceJar, "/api/auth/delete-user", {
            body: { password: "WrongPassword!999" },
          });
          expect(wrongPasswordRes.status).toBe(400);
          const wrongPasswordBody = yield* decodeResponseJson(wrongPasswordRes, ErrorBodySchema);
          expect(wrongPasswordBody.code).toBe("INVALID_PASSWORD");

          // 6. Missing or empty password on a password-based account MUST also fail (400)
          const emptyPasswordRes = yield* callAuth(aliceJar, "/api/auth/delete-user", {
            body: { password: "" },
          });
          expect(emptyPasswordRes.status).toBe(400);

          const omittedPasswordRes = yield* callAuth(aliceJar, "/api/auth/delete-user", {
            body: {},
          });
          expect(omittedPasswordRes.status).toBe(400);

          // Verify Alice is still completely intact after failed attempts
          const sessionStillValidRes = yield* callAuth(aliceJar, "/api/session");
          const sessionStillValid = yield* decodeResponseJson(
            sessionStillValidRes,
            SessionResponseSchema,
          );
          expect(sessionStillValid.authenticated).toBe(true);
          expect(sessionStillValid.user?.id).toBe(alice.id);
          const membershipsBefore409 = yield* store.listMembershipsForUser(alice.id);
          expect(membershipsBefore409.length).toBe(2);
          const aliceKeyBeforeDelete = yield* store.findApiKeyByHash(aliceKeyHash);
          expect(aliceKeyBeforeDelete?.revoked).toBe(false);

          // 7. Sole owner of a shared workspace (`ws_shared` has Bob as editor) MUST be blocked with 409
          const soleOwnerRes = yield* callAuth(aliceJar, "/api/auth/delete-user", {
            body: { password: alicePassword },
          });
          expect(soleOwnerRes.status).toBe(409);
          const soleOwnerBody = yield* decodeResponseJson(soleOwnerRes, ErrorBodySchema);
          expect(soleOwnerBody.code).toBe("SOLE_WORKSPACE_OWNER");

          // Verify Alice, session, and memberships remain intact after 409 rejection
          const sessionAfter409Res = yield* callAuth(aliceJar, "/api/session");
          const sessionAfter409 = yield* decodeResponseJson(
            sessionAfter409Res,
            SessionResponseSchema,
          );
          expect(sessionAfter409.authenticated).toBe(true);
          const membershipsAfter409 = yield* store.listMembershipsForUser(alice.id);
          expect(membershipsAfter409.length).toBe(2);

          // 8. Promote Bob to co-owner of `ws_shared` — Alice is still the sole owner of `ws_solo`,
          //    so deletion MUST still be blocked with 409 until `ws_solo` is erased.
          yield* store.upsertMembership({
            email: bob.email,
            mfaEnabled: false,
            name: bob.name,
            role: "owner",
            userId: bob.id,
            workspaceId: "ws_shared",
          });

          const stillSoleOnSoloWsRes = yield* callAuth(aliceJar, "/api/auth/delete-user", {
            body: { password: alicePassword },
          });
          expect(stillSoleOnSoloWsRes.status).toBe(409);
          const stillSoleOnSoloWsBody = yield* decodeResponseJson(
            stillSoleOnSoloWsRes,
            ErrorBodySchema,
          );
          expect(stillSoleOnSoloWsBody.code).toBe("SOLE_WORKSPACE_OWNER");

          // Erase `ws_solo` so Alice is no longer the sole owner of any workspace.
          yield* eraseWorkspaceCascade({ workspaceId: "ws_solo" });

          // 9. Valid account deletion with right password MUST return 200, expire session cookies,
          //    invalidate the session, remove Alice + memberships, and revoke Alice's API keys & OAuth tokens
          const deleteRes = yield* callAuth(aliceJar, "/api/auth/delete-user", {
            body: { password: alicePassword },
          });
          expect(deleteRes.status).toBe(200);
          const deleteCookies = aliceJar.applyResponse(deleteRes);
          expect(deleteCookies.length).toBeGreaterThanOrEqual(2);
          expect(
            deleteCookies.some(
              (cookie) => cookie.includes("session_token=") && cookie.includes("Max-Age=0"),
            ),
          ).toBe(true);
          const deleteBody = yield* decodeResponseJson(deleteRes, DeleteUserSuccessSchema);
          expect(deleteBody.success).toBe(true);

          // Replaying Alice's pre-deletion session cookie AND second-device session must both be unauthenticated
          const replaySessionRes = yield* callAuth(null, "/api/session", {
            extraHeaders: { cookie: aliceOriginalCookieHeader },
          });
          const replaySession = yield* decodeResponseJson(replaySessionRes, SessionResponseSchema);
          expect(replaySession.authenticated).toBe(false);

          const secondDeviceSessionRes = yield* callAuth(null, "/api/session", {
            extraHeaders: { cookie: aliceSecondCookieHeader },
          });
          const secondDeviceSession = yield* decodeResponseJson(
            secondDeviceSessionRes,
            SessionResponseSchema,
          );
          expect(secondDeviceSession.authenticated).toBe(false);

          // Shared workspace SAML provider must survive and transfer ownership to co-owner Bob;
          // solo workspace SAML provider must be cleaned up.
          const samlProvidersAfter = yield* Effect.promise(async () => {
            const context = await betterAuth.auth.$context;
            const shared = await context.adapter.findOne<{ readonly userId: string }>({
              model: "ssoProvider",
              where: [{ field: "providerId", value: sharedSamlProviderId }],
            });
            const solo = await context.adapter.findOne<{ readonly userId: string }>({
              model: "ssoProvider",
              where: [{ field: "providerId", value: soloSamlProviderId }],
            });
            return { shared, solo };
          });
          expect(samlProvidersAfter.shared?.userId).toBe(bob.id);
          expect(samlProvidersAfter.solo).toBeNull();

          // Signing back in with Alice's deleted credentials must fail (401)
          const signInDeletedRes = yield* callAuth(null, "/api/auth/sign-in/email", {
            body: { email: alice.email, password: alicePassword },
          });
          expect(signInDeletedRes.status).toBe(401);

          // OperationalStore cleanup: Alice's memberships removed, API keys revoked
          const aliceMembershipsAfter = yield* store.listMembershipsForUser(alice.id);
          expect(aliceMembershipsAfter).toEqual([]);
          const aliceKeyAfter = yield* store.findApiKeyByHash(aliceKeyHash);
          expect(aliceKeyAfter?.revoked).toBe(true);
          const sharedKeysAfter = yield* store.listApiKeys("ws_shared");
          expect(sharedKeysAfter.some((apiKey) => apiKey.id === "key_alice_shared")).toBe(false);

          // AuthService rejects Alice's API key and Better Auth rejects Alice's OAuth bearer token & 2FA row
          const aliceApiKeyAuthExit = yield* Effect.exit(
            authService.resolveHeaders(
              Headers.fromInput({ authorization: `Bearer ${aliceRawKey}` }),
            ),
          );
          expect(Exit.isFailure(aliceApiKeyAuthExit)).toBe(true);
          const oauthAfterDelete = yield* betterAuth.verifyOAuthBearer(aliceOAuthRawToken);
          expect(oauthAfterDelete.active).toBe(false);
          const remainingTwoFactor = yield* Effect.promise(async () => {
            const context = await betterAuth.auth.$context;
            return await context.adapter.findOne({
              model: "twoFactor",
              where: [{ field: "userId", value: alice.id }],
            });
          });
          expect(remainingTwoFactor).toBeNull();
          const idempotentCleanup = yield* store.deleteUserData(alice.id);
          expect(idempotentCleanup).toEqual({
            deletedMemberships: 0,
            revokedApiKeys: 0,
          });

          // Bob's session, membership, and API key MUST remain completely intact
          const bobSessionRes = yield* callAuth(bobJar, "/api/session");
          const bobSession = yield* decodeResponseJson(bobSessionRes, SessionResponseSchema);
          expect(bobSession.authenticated).toBe(true);
          expect(bobSession.user?.id).toBe(bob.id);
          expect(bobSession.workspaces).toEqual([{ id: "ws_shared", role: "owner" }]);
          const bobKeyAfter = yield* store.findApiKeyByHash(bobKeyHash);
          expect(bobKeyAfter?.revoked).toBe(false);
          const bobApiKeyAuthExit = yield* Effect.exit(
            authService.resolveHeaders(Headers.fromInput({ authorization: `Bearer ${bobRawKey}` })),
          );
          expect(Exit.isSuccess(bobApiKeyAuthExit)).toBe(true);
        }).pipe(Effect.provide(sharedLayer));
      }),
  );

  it.live("allows passwordless OAuth/SAML users to delete their account on a fresh session", () =>
    Effect.gen(function* () {
      const apiUrl = "https://api.peal.example";
      const appUrl = "https://app.peal.example";
      const appLayer = buildMemoryAppLayer({ apiUrl, appUrl });
      const sharedContext = yield* Layer.build(appLayer);
      const sharedLayer = Layer.succeedContext(sharedContext);
      const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
      const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
      yield* Effect.addFinalizer(() => Effect.promise(dispose));

      yield* Effect.gen(function* () {
        const betterAuth = yield* PealBetterAuth;
        const store = yield* OperationalStore;

        // Provision a real Better Auth session, then convert the user into a passwordless
        // OAuth-only (Google) account by removing the credential account and linking Google.
        const jar = new Rfc6265CookieJar();
        const signUpRes = yield* Effect.promise(() =>
          handler(
            new Request(`${apiUrl}/api/auth/sign-up/email`, {
              body: JSON.stringify({
                email: "oauth-user@peal.example",
                name: "OAuth User",
                password: "TemporaryInitPassword!2026",
              }),
              headers: { "content-type": "application/json", origin: appUrl },
              method: "POST",
            }),
          ),
        );
        expect(signUpRes.status).toBe(200);
        jar.applyResponse(signUpRes);
        const signUpBody = yield* decodeResponseJson(signUpRes, SignUpResponseSchema);
        const userId = signUpBody.user.id;
        const cookieHeader = jar.toHeader();

        yield* Effect.promise(async () => {
          const context = await betterAuth.auth.$context;
          await context.adapter.deleteMany({
            model: "account",
            where: [
              { field: "userId", value: userId },
              { field: "providerId", value: "credential" },
            ],
          });
          await context.internalAdapter.linkAccount({
            accountId: "google_sub_999",
            providerId: "google",
            userId,
          });
        });

        yield* store.upsertMembership({
          email: "oauth-user@peal.example",
          mfaEnabled: false,
          name: "OAuth User",
          role: "owner",
          userId,
          workspaceId: "ws_oauth_solo",
        });
        yield* store.upsertMembership({
          email: "oauth-co-owner@peal.example",
          mfaEnabled: false,
          name: "OAuth Co-Owner",
          role: "owner",
          userId: "usr_oauth_co_owner",
          workspaceId: "ws_oauth_solo",
        });

        // Confirm session is active
        const beforeRes = yield* Effect.promise(() =>
          handler(
            new Request(`${apiUrl}/api/session`, {
              headers: { cookie: cookieHeader, origin: appUrl },
            }),
          ),
        );
        const sessionBefore = yield* decodeResponseJson(beforeRes, SessionResponseSchema);
        expect(sessionBefore.authenticated).toBe(true);

        // Stale session (>24h old) on passwordless account MUST fail with 400 SESSION_EXPIRED
        yield* Effect.promise(async () => {
          const context = await betterAuth.auth.$context;
          await context.adapter.updateMany({
            model: "session",
            update: { createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000) },
            where: [{ field: "userId", value: userId }],
          });
        });

        const staleDeleteRes = yield* Effect.promise(() =>
          handler(
            new Request(`${apiUrl}/api/auth/delete-user`, {
              body: JSON.stringify({}),
              headers: {
                "content-type": "application/json",
                cookie: cookieHeader,
                origin: appUrl,
              },
              method: "POST",
            }),
          ),
        );
        expect(staleDeleteRes.status).toBe(400);
        const staleBody = yield* decodeResponseJson(staleDeleteRes, ErrorBodySchema);
        expect(staleBody.code).toBe("SESSION_EXPIRED");

        // Refresh session createdAt so passwordless deletion proceeds on a fresh session
        yield* Effect.promise(async () => {
          const context = await betterAuth.auth.$context;
          await context.adapter.updateMany({
            model: "session",
            update: { createdAt: new Date() },
            where: [{ field: "userId", value: userId }],
          });
        });

        // Delete without password (passwordless OAuth account on fresh session)
        const deleteRes = yield* Effect.promise(() =>
          handler(
            new Request(`${apiUrl}/api/auth/delete-user`, {
              body: JSON.stringify({}),
              headers: {
                "content-type": "application/json",
                cookie: cookieHeader,
                origin: appUrl,
              },
              method: "POST",
            }),
          ),
        );
        expect(deleteRes.status).toBe(200);
        const deleteBody = yield* decodeResponseJson(deleteRes, DeleteUserSuccessSchema);
        expect(deleteBody.success).toBe(true);

        // Session invalidated and membership removed
        const afterRes = yield* Effect.promise(() =>
          handler(
            new Request(`${apiUrl}/api/session`, {
              headers: { cookie: cookieHeader, origin: appUrl },
            }),
          ),
        );
        const sessionAfter = yield* decodeResponseJson(afterRes, SessionResponseSchema);
        expect(sessionAfter.authenticated).toBe(false);
        const remainingMemberships = yield* store.listMembershipsForUser(userId);
        expect(remainingMemberships).toEqual([]);
      }).pipe(Effect.provide(sharedLayer));
    }),
  );

  it.live(
    "serializes concurrent co-owner deletions so a shared workspace is never left ownerless",
    () =>
      Effect.gen(function* () {
        const apiUrl = "https://api.peal.example";
        const appUrl = "https://app.peal.example";
        const appLayer = buildMemoryAppLayer({ apiUrl, appUrl });
        const sharedContext = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedContext);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;

          const signUp = (
            email: string,
            { name, password }: { readonly name: string; readonly password: string },
          ) =>
            Effect.gen(function* () {
              const jar = new Rfc6265CookieJar();
              const response = yield* Effect.promise(() =>
                handler(
                  new Request(`${apiUrl}/api/auth/sign-up/email`, {
                    body: JSON.stringify({ email, name, password }),
                    headers: { "content-type": "application/json", origin: appUrl },
                    method: "POST",
                  }),
                ),
              );
              expect(response.status).toBe(200);
              jar.applyResponse(response);
              const body = yield* decodeResponseJson(response, SignUpResponseSchema);

              return { cookieHeader: jar.toHeader(), password, user: body.user };
            });

          const ownerA = yield* signUp("race-a@peal.example", {
            name: "Owner A",
            password: "OwnerAPass!2026",
          });
          const ownerB = yield* signUp("race-b@peal.example", {
            name: "Owner B",
            password: "OwnerBPass!2026",
          });
          const editorC = yield* signUp("race-c@peal.example", {
            name: "Editor C",
            password: "EditorCPass!2026",
          });

          yield* store.upsertMembership({
            email: ownerA.user.email,
            mfaEnabled: false,
            name: ownerA.user.name,
            role: "owner",
            userId: ownerA.user.id,
            workspaceId: "ws_race_mem",
          });
          yield* store.upsertMembership({
            email: ownerB.user.email,
            mfaEnabled: false,
            name: ownerB.user.name,
            role: "owner",
            userId: ownerB.user.id,
            workspaceId: "ws_race_mem",
          });
          yield* store.upsertMembership({
            email: editorC.user.email,
            mfaEnabled: false,
            name: editorC.user.name,
            role: "editor",
            userId: editorC.user.id,
            workspaceId: "ws_race_mem",
          });

          const [resA, resB] = yield* Effect.promise(() =>
            Promise.all([
              handler(
                new Request(`${apiUrl}/api/auth/delete-user`, {
                  body: JSON.stringify({ password: ownerA.password }),
                  headers: {
                    "content-type": "application/json",
                    cookie: ownerA.cookieHeader,
                    origin: appUrl,
                  },
                  method: "POST",
                }),
              ),
              handler(
                new Request(`${apiUrl}/api/auth/delete-user`, {
                  body: JSON.stringify({ password: ownerB.password }),
                  headers: {
                    "content-type": "application/json",
                    cookie: ownerB.cookieHeader,
                    origin: appUrl,
                  },
                  method: "POST",
                }),
              ),
            ]),
          );

          const statuses = [resA.status, resB.status].toSorted((left, right) => left - right);
          expect(statuses).toEqual([200, 409]);

          const remainingMembers = yield* store.listWorkspaceMembers("ws_race_mem");
          expect(remainingMembers.filter((member) => member.role === "owner").length).toBe(1);
          expect(remainingMembers.some((member) => member.userId === editorC.user.id)).toBe(true);
        }).pipe(Effect.provide(sharedLayer));
      }),
  );

  it.live(
    "blocks sole owner of a one-member workspace without mutating data, then allows deletion once an erasure job exists",
    () =>
      Effect.gen(function* () {
        const apiUrl = "https://api.peal.example";
        const appUrl = "https://app.peal.example";
        const appLayer = buildMemoryAppLayer({ apiUrl, appUrl });
        const sharedContext = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedContext);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const password = "SoloOwnerPass!2026";
          const jar = new Rfc6265CookieJar();
          const signUpRes = yield* Effect.promise(() =>
            handler(
              new Request(`${apiUrl}/api/auth/sign-up/email`, {
                body: JSON.stringify({
                  email: "single-member-owner@peal.example",
                  name: "Single Owner",
                  password,
                }),
                headers: { "content-type": "application/json", origin: appUrl },
                method: "POST",
              }),
            ),
          );
          expect(signUpRes.status).toBe(200);
          jar.applyResponse(signUpRes);
          const signUpBody = yield* decodeResponseJson(signUpRes, SignUpResponseSchema);
          const user = signUpBody.user;
          const wsId = "ws_single_member_block";

          yield* store.upsertMembership({
            email: user.email,
            mfaEnabled: false,
            name: user.name,
            role: "owner",
            userId: user.id,
            workspaceId: wsId,
          });
          yield* store.saveEncryptedToken({
            accessTokenCiphertext: "v1:synthetic_ciphertext",
            accountKind: "social",
            accountRefId: "acc_single_x",
            expiresAtMs: null,
            externalAccountId: "ext_single_x",
            handle: "@singleowner",
            loginCustomerId: null,
            platform: "x",
            refreshTokenCiphertext: null,
            scopes: "tweet.write",
            serviceUrl: null,
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          yield* store.enqueueJob({
            fingerprint: "fp_single_pub",
            id: "job_single_pub",
            kind: "publishPost",
            maxAttempts: 3,
            payloadJson: "{}",
            runAtMs: Date.now() + 60_000,
            targetRef: "post_single_1",
            workspaceId: wsId,
          });

          const blockedRes = yield* Effect.promise(() =>
            handler(
              new Request(`${apiUrl}/api/auth/delete-user`, {
                body: JSON.stringify({ password }),
                headers: {
                  "content-type": "application/json",
                  cookie: jar.toHeader(),
                  origin: appUrl,
                },
                method: "POST",
              }),
            ),
          );
          expect(blockedRes.status).toBe(409);
          const blockedBody = yield* decodeResponseJson(blockedRes, ErrorBodySchema);
          expect(blockedBody.code).toBe("SOLE_WORKSPACE_OWNER");
          expect(blockedBody.message).toContain("Settings → General");
          expect(blockedBody.message).toContain("try again in a minute");

          // User, session, membership, stored token, and scheduled job MUST all remain intact.
          const sessionStillActiveRes = yield* Effect.promise(() =>
            handler(
              new Request(`${apiUrl}/api/session`, {
                headers: { cookie: jar.toHeader(), origin: appUrl },
              }),
            ),
          );
          const sessionStillActive = yield* decodeResponseJson(
            sessionStillActiveRes,
            SessionResponseSchema,
          );
          expect(sessionStillActive.authenticated).toBe(true);
          const membershipStillPresent = yield* store.getMembership(wsId, user.id);
          const tokensStillPresent = yield* store.listWorkspaceTokens(wsId);
          const jobStillPresent = yield* store.getJob("job_single_pub");
          expect(membershipStillPresent).not.toBeNull();
          expect(tokensStillPresent.length).toBe(1);
          expect(jobStillPresent).not.toBeNull();

          // Once an erasure job exists for the workspace, deleting the personal account is allowed.
          yield* store.enqueueJob({
            fingerprint: null,
            id: `erasure_${wsId}`,
            kind: "erasure",
            maxAttempts: 5,
            payloadJson: JSON.stringify({ workspaceId: wsId }),
            runAtMs: Date.now() + 60_000,
            targetRef: wsId,
            workspaceId: wsId,
          });

          const allowedRes = yield* Effect.promise(() =>
            handler(
              new Request(`${apiUrl}/api/auth/delete-user`, {
                body: JSON.stringify({ password }),
                headers: {
                  "content-type": "application/json",
                  cookie: jar.toHeader(),
                  origin: appUrl,
                },
                method: "POST",
              }),
            ),
          );
          expect(allowedRes.status).toBe(200);
          const membershipsAfterAllowed = yield* store.listMembershipsForUser(user.id);
          expect(membershipsAfterAllowed).toEqual([]);
        }).pipe(Effect.provide(sharedLayer));
      }),
  );

  it.effect(
    "delays PostHog person erasure for 60 seconds after account deletion and erases once due",
    () =>
      Effect.gen(function* () {
        const apiUrl = "https://api.peal.example";
        const appUrl = "https://app.peal.example";
        const appLayer = buildMemoryAppLayer({ apiUrl, appUrl });
        const sharedContext = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedContext);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const posthog = yield* PostHogService;
          const password = "PostHogDelayPass!2026";
          const jar = new Rfc6265CookieJar();

          const signUpRes = yield* Effect.promise(() =>
            handler(
              new Request(`${apiUrl}/api/auth/sign-up/email`, {
                body: JSON.stringify({
                  email: "posthog-delay@peal.example",
                  name: "PostHog Delay User",
                  password,
                }),
                headers: { "content-type": "application/json", origin: appUrl },
                method: "POST",
              }),
            ),
          );
          expect(signUpRes.status).toBe(200);
          jar.applyResponse(signUpRes);
          const signUpBody = yield* decodeResponseJson(signUpRes, SignUpResponseSchema);
          const userId = signUpBody.user.id;

          const deleteRes = yield* Effect.promise(() =>
            handler(
              new Request(`${apiUrl}/api/auth/delete-user`, {
                body: JSON.stringify({ password }),
                headers: {
                  "content-type": "application/json",
                  cookie: jar.toHeader(),
                  origin: appUrl,
                },
                method: "POST",
              }),
            ),
          );
          expect(deleteRes.status).toBe(200);

          const afterDeleteMs = Date.now();
          yield* TestClock.setTime(afterDeleteMs);

          const cleanupJob = yield* store.getJob(`user_cleanup_${userId}`);
          expect(cleanupJob?.kind).toBe("userCleanup");
          expect(cleanupJob?.status).toBe("pending");

          // Before 60 seconds have elapsed, no PostHog erasure runs.
          const immediateRun = yield* runUserCleanupOnce();
          const erasuresImmediate = yield* posthog.getErasures;
          expect(immediateRun).toEqual({ cleanedUsers: 0, failedCleanups: 0 });
          expect(erasuresImmediate).toEqual([]);

          yield* TestClock.adjust("50 seconds");
          const prematureRun = yield* runUserCleanupOnce();
          const erasuresPremature = yield* posthog.getErasures;
          expect(prematureRun).toEqual({ cleanedUsers: 0, failedCleanups: 0 });
          expect(erasuresPremature).toEqual([]);

          // After 60 seconds total, the cleanup job runs and erases the user in PostHog.
          yield* TestClock.adjust("10 seconds");
          const dueRun = yield* runUserCleanupOnce();
          const erasuresAfterDue = yield* posthog.getErasures;
          expect(dueRun).toEqual({ cleanedUsers: 1, failedCleanups: 0 });
          expect(erasuresAfterDue).toContain(userId);
        }).pipe(Effect.provide(sharedLayer));
      }),
  );

  it.effect(
    "returns 200 when PostHog erasure fails, requeues job with lastError, and completes once PostHog recovers",
    () =>
      Effect.gen(function* () {
        let shouldFailPostHog = true;
        const flakyPostHogLayer = Layer.effect(
          PostHogService,
          Effect.gen(function* () {
            const inner = yield* PostHogService;

            return {
              ...inner,
              erasePerson: (distinctId) =>
                Effect.suspend(() =>
                  shouldFailPostHog
                    ? Effect.fail(new ErasureDeliveryFailed({ reason: "PostHog 503 unavailable" }))
                    : inner.erasePerson(distinctId),
                ),
            };
          }),
        ).pipe(Layer.provide(PostHogServiceMemory));

        const apiUrl = "https://api.peal.example";
        const appUrl = "https://app.peal.example";
        const appLayer = buildMemoryAppLayer({
          apiUrl,
          appUrl,
          posthogLayer: flakyPostHogLayer,
        });
        const sharedContext = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedContext);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* Effect.gen(function* () {
          const store = yield* OperationalStore;
          const posthog = yield* PostHogService;
          const password = "PostHogRetryPass!2026";
          const jar = new Rfc6265CookieJar();

          const signUpRes = yield* Effect.promise(() =>
            handler(
              new Request(`${apiUrl}/api/auth/sign-up/email`, {
                body: JSON.stringify({
                  email: "posthog-retry@peal.example",
                  name: "PostHog Retry User",
                  password,
                }),
                headers: { "content-type": "application/json", origin: appUrl },
                method: "POST",
              }),
            ),
          );
          expect(signUpRes.status).toBe(200);
          jar.applyResponse(signUpRes);
          const signUpBody = yield* decodeResponseJson(signUpRes, SignUpResponseSchema);
          const userId = signUpBody.user.id;

          // Deletion still returns 200 immediately even though PostHog is failing.
          const deleteRes = yield* Effect.promise(() =>
            handler(
              new Request(`${apiUrl}/api/auth/delete-user`, {
                body: JSON.stringify({ password }),
                headers: {
                  "content-type": "application/json",
                  cookie: jar.toHeader(),
                  origin: appUrl,
                },
                method: "POST",
              }),
            ),
          );
          expect(deleteRes.status).toBe(200);

          yield* TestClock.setTime(Date.now());
          yield* TestClock.adjust("60 seconds");

          const failedRun = yield* runUserCleanupOnce();
          expect(failedRun).toEqual({ cleanedUsers: 0, failedCleanups: 1 });
          const requeuedJob = yield* store.getJob(`user_cleanup_${userId}`);
          const erasuresAfterFailure = yield* posthog.getErasures;
          expect(requeuedJob?.status).toBe("pending");
          expect(requeuedJob?.attempts).toBe(1);
          expect(requeuedJob?.lastError).toContain("PostHog 503 unavailable");
          expect(erasuresAfterFailure).toEqual([]);

          // Once PostHog recovers and backoff elapses, the retry succeeds.
          shouldFailPostHog = false;
          yield* TestClock.adjust("2 minutes");

          const recoveredRun = yield* runUserCleanupOnce();
          expect(recoveredRun).toEqual({ cleanedUsers: 1, failedCleanups: 0 });
          const completedJob = yield* store.getJob(`user_cleanup_${userId}`);
          const erasuresAfterRecovery = yield* posthog.getErasures;
          expect(completedJob).toBeNull();
          expect(erasuresAfterRecovery).toContain(userId);
        }).pipe(Effect.provide(sharedLayer));
      }),
  );

  it.live(
    "encrypts Better Auth social OAuth tokens at rest and decrypts encrypted and legacy plaintext values",
    () =>
      Effect.gen(function* () {
        const apiUrl = "https://api.peal.example";
        const appUrl = "https://app.peal.example";
        const appLayer = buildMemoryAppLayer({
          apiUrl,
          appUrl,
          githubClientId: Option.some("synthetic_github_client_id"),
          githubClientSecret: Option.some(Redacted.make("synthetic_github_client_secret")),
          googleClientId: Option.some("synthetic_google_client_id"),
          googleClientSecret: Option.some(Redacted.make("synthetic_google_client_secret")),
        });
        const sharedContext = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedContext);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const StoredOAuthAccountSchema = Schema.Struct({
          accessToken: Schema.NullOr(Schema.String),
          refreshToken: Schema.NullOr(Schema.String),
        });

        yield* Effect.gen(function* () {
          const betterAuth = yield* PealBetterAuth;
          expect(betterAuth.auth.options.account?.encryptOAuthTokens).toBe(true);

          const signUpRes = yield* Effect.promise(() =>
            handler(
              new Request(`${apiUrl}/api/auth/sign-up/email`, {
                body: JSON.stringify({
                  email: "oauth-encrypt@peal.example",
                  name: "OAuth Encrypt Tester",
                  password: "OAuthEncryptPass!2026",
                }),
                headers: { "content-type": "application/json", origin: appUrl },
                method: "POST",
              }),
            ),
          );
          expect(signUpRes.status).toBe(200);
          const { user } = yield* decodeResponseJson(signUpRes, SignUpResponseSchema);

          const legacyPlaintextAccess = "synthetic_legacy_plaintext_access_token";
          const legacyPlaintextRefresh = "synthetic_legacy_plaintext_refresh_token";
          const refreshedAccess = "synthetic_google_oauth_access_token_value";
          const refreshedRefresh = "synthetic_google_oauth_refresh_token_value";
          const observedRefreshInputs: string[] = [];

          const verification = yield* Effect.promise(async () => {
            const context = await betterAuth.auth.$context;
            const googleProvider = context.socialProviders.find(
              (provider) => provider.id === "google",
            );
            if (googleProvider === undefined) {
              throw new Error("Expected Google social provider to be configured");
            }
            googleProvider.refreshAccessToken = async (incomingRefreshToken) => {
              observedRefreshInputs.push(incomingRefreshToken);

              return {
                accessToken: refreshedAccess,
                accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
                refreshToken: refreshedRefresh,
              };
            };

            const linked = await context.internalAdapter.linkAccount({
              accessToken: legacyPlaintextAccess,
              accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
              accountId: "google_sub_encrypted_test",
              providerId: "google",
              refreshToken: legacyPlaintextRefresh,
              userId: user.id,
            });

            // Legacy unencrypted rows remain readable after enabling `encryptOAuthTokens: true`.
            const legacyResolved = await betterAuth.auth.api.getAccessToken({
              body: { accountId: linked.id, userId: user.id },
            });

            // First refresh reads the legacy plaintext refresh token and stores encrypted tokens at rest.
            await betterAuth.auth.api.refreshToken({
              body: { accountId: linked.id, userId: user.id },
            });
            const rawAfterFirstRefresh = await context.adapter.findOne<object>({
              model: "account",
              where: [{ field: "id", value: linked.id }],
            });
            const storedFirst =
              Schema.decodeUnknownSync(StoredOAuthAccountSchema)(rawAfterFirstRefresh);
            const decryptedAccess = await betterAuth.auth.api.getAccessToken({
              body: { accountId: linked.id, userId: user.id },
            });

            // Second refresh proves Better Auth decrypts the stored encrypted refresh token and re-encrypts with a fresh nonce.
            await betterAuth.auth.api.refreshToken({
              body: { accountId: linked.id, userId: user.id },
            });
            const rawAfterSecondRefresh = await context.adapter.findOne<object>({
              model: "account",
              where: [{ field: "id", value: linked.id }],
            });
            const storedSecond =
              Schema.decodeUnknownSync(StoredOAuthAccountSchema)(rawAfterSecondRefresh);

            return { decryptedAccess, legacyResolved, storedFirst, storedSecond };
          });

          expect(verification.legacyResolved.accessToken).toBe(legacyPlaintextAccess);
          expect(observedRefreshInputs).toEqual([legacyPlaintextRefresh, refreshedRefresh]);

          expect(verification.storedFirst.accessToken).not.toBeNull();
          expect(verification.storedFirst.accessToken).not.toBe(refreshedAccess);
          expect(verification.storedFirst.accessToken).not.toContain(refreshedAccess);
          expect(verification.storedSecond.accessToken).not.toBe(
            verification.storedFirst.accessToken,
          );

          expect(verification.storedFirst.refreshToken).not.toBeNull();
          expect(verification.storedFirst.refreshToken).not.toBe(refreshedRefresh);
          expect(verification.storedFirst.refreshToken).not.toContain(refreshedRefresh);
          expect(verification.storedSecond.refreshToken).not.toBe(
            verification.storedFirst.refreshToken,
          );

          expect(verification.decryptedAccess.accessToken).toBe(refreshedAccess);
        }).pipe(Effect.provide(sharedLayer));
      }),
  );

  it.live(
    "purges Better Auth verification rows for the deleted user while keeping other users' rows intact",
    () =>
      Effect.gen(function* () {
        const apiUrl = "https://api.peal.example";
        const appUrl = "https://app.peal.example";
        const appLayer = buildMemoryAppLayer({ apiUrl, appUrl });
        const sharedContext = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedContext);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const VerificationRowSchema = Schema.Array(
          Schema.Struct({
            identifier: Schema.String,
            value: Schema.String,
          }),
        );

        const callAuth = (
          jar: Rfc6265CookieJar | null,
          path: string,
          body?: Readonly<Record<string, boolean | string>>,
        ) =>
          Effect.promise(async () => {
            const headers = new globalThis.Headers({ origin: appUrl });
            const cookieHeader = jar?.toHeader() ?? "";
            if (cookieHeader.length > 0) {
              headers.set("cookie", cookieHeader);
            }
            if (body !== undefined) {
              headers.set("content-type", "application/json");
            }

            return await handler(
              new Request(`${apiUrl}${path}`, {
                ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
                headers,
                method: body !== undefined ? "POST" : "GET",
              }),
            );
          });

        yield* Effect.gen(function* () {
          const betterAuth = yield* PealBetterAuth;
          const alicePassword = "AliceVerifPass!2026";
          const aliceJar = new Rfc6265CookieJar();
          const aliceSignUpRes = yield* callAuth(aliceJar, "/api/auth/sign-up/email", {
            email: "alice-verif@peal.example",
            name: "Alice Verification",
            password: alicePassword,
          });
          expect(aliceSignUpRes.status).toBe(200);
          aliceJar.applyResponse(aliceSignUpRes);
          const alice = (yield* decodeResponseJson(aliceSignUpRes, SignUpResponseSchema)).user;

          const bobJar = new Rfc6265CookieJar();
          const bobSignUpRes = yield* callAuth(bobJar, "/api/auth/sign-up/email", {
            email: "bob-verif@peal.example",
            name: "Bob Verification",
            password: "BobVerifPass!2026",
          });
          expect(bobSignUpRes.status).toBe(200);
          bobJar.applyResponse(bobSignUpRes);
          const bob = (yield* decodeResponseJson(bobSignUpRes, SignUpResponseSchema)).user;

          // Enroll Alice in TOTP 2FA, sign out, and sign back in with `trustDevice: true`
          // so Better Auth writes a real `trust-device-*` row in `verification` with `value = alice.id`.
          const enable2faRes = yield* callAuth(aliceJar, "/api/auth/two-factor/enable", {
            password: alicePassword,
          });
          expect(enable2faRes.status).toBe(200);
          const { totpURI } = yield* decodeResponseJson(
            enable2faRes,
            EnableTwoFactorResponseSchema,
          );
          const enrollCode = yield* Effect.promise(() => generateTotpCodeFromUri(totpURI));
          const verifyEnrollRes = yield* callAuth(aliceJar, "/api/auth/two-factor/verify-totp", {
            code: enrollCode,
          });
          expect(verifyEnrollRes.status).toBe(200);
          aliceJar.applyResponse(verifyEnrollRes);

          const signOutRes = yield* callAuth(aliceJar, "/api/auth/sign-out", {});
          expect(signOutRes.status).toBe(200);
          aliceJar.applyResponse(signOutRes);

          const signInRes = yield* callAuth(aliceJar, "/api/auth/sign-in/email", {
            email: alice.email,
            password: alicePassword,
          });
          expect(signInRes.status).toBe(200);
          aliceJar.applyResponse(signInRes);

          const loginCode = yield* Effect.promise(() => generateTotpCodeFromUri(totpURI));
          const trustDeviceRes = yield* callAuth(aliceJar, "/api/auth/two-factor/verify-totp", {
            code: loginCode,
            trustDevice: true,
          });
          expect(trustDeviceRes.status).toBe(200);
          aliceJar.applyResponse(trustDeviceRes);

          // Also seed email verification, uppercase email verification, password reset, and signup-password rows
          // for Alice, plus sibling rows for Bob that must survive Alice's deletion.
          const expiresAt = new Date(Date.now() + 3_600_000);
          yield* Effect.promise(async () => {
            const context = await betterAuth.auth.$context;
            await context.internalAdapter.createVerificationValue({
              expiresAt,
              identifier: alice.email,
              value: "synthetic_alice_email_verify_token",
            });
            await context.internalAdapter.createVerificationValue({
              expiresAt,
              identifier: alice.email.toUpperCase(),
              value: "synthetic_alice_email_verify_upper",
            });
            await context.internalAdapter.createVerificationValue({
              expiresAt,
              identifier: "reset-password:synthetic_alice_reset",
              value: alice.id,
            });
            await context.internalAdapter.createVerificationValue({
              expiresAt,
              identifier: chosenPasswordIdentifier(alice.id),
              value: "synthetic_alice_signup_hash",
            });
            await context.internalAdapter.createVerificationValue({
              expiresAt,
              identifier: "trust-device-synthetic_bob_browser",
              value: bob.id,
            });
            await context.internalAdapter.createVerificationValue({
              expiresAt,
              identifier: bob.email,
              value: "synthetic_bob_email_verify_token",
            });
          });

          const rowsBefore = yield* Effect.promise(async () => {
            const context = await betterAuth.auth.$context;
            const raw = await context.adapter.findMany<object>({ model: "verification" });
            return Schema.decodeUnknownSync(VerificationRowSchema)(raw);
          });
          expect(
            rowsBefore.some(
              (row) => row.identifier.startsWith("trust-device-") && row.value === alice.id,
            ),
          ).toBe(true);
          expect(
            rowsBefore.some((row) => row.identifier.toLowerCase() === alice.email.toLowerCase()),
          ).toBe(true);
          expect(
            rowsBefore.some((row) => row.identifier === chosenPasswordIdentifier(alice.id)),
          ).toBe(true);

          const deleteRes = yield* callAuth(aliceJar, "/api/auth/delete-user", {
            password: alicePassword,
          });
          expect(deleteRes.status).toBe(200);

          const rowsAfter = yield* Effect.promise(async () => {
            const context = await betterAuth.auth.$context;
            const raw = await context.adapter.findMany<object>({ model: "verification" });
            return Schema.decodeUnknownSync(VerificationRowSchema)(raw);
          });
          expect(rowsAfter.some((row) => row.value === alice.id)).toBe(false);
          expect(
            rowsAfter.some((row) => row.identifier.toLowerCase() === alice.email.toLowerCase()),
          ).toBe(false);
          expect(
            rowsAfter.some((row) => row.identifier === chosenPasswordIdentifier(alice.id)),
          ).toBe(false);

          // Bob's verification rows must remain intact.
          expect(
            rowsAfter.some(
              (row) =>
                row.identifier === "trust-device-synthetic_bob_browser" && row.value === bob.id,
            ),
          ).toBe(true);
          expect(
            rowsAfter.some(
              (row) =>
                row.identifier === bob.email && row.value === "synthetic_bob_email_verify_token",
            ),
          ).toBe(true);
        }).pipe(Effect.provide(sharedLayer));
      }),
  );
});

/** An app with one signed-up person, whose operational data can be made impossible to delete. */
const makeDeletableAccount = Effect.gen(function* () {
  const apiUrl = "https://api.peal.example";
  const appUrl = "https://app.peal.example";
  const reached = yield* Deferred.make<void>();
  const server = { stopsAtCleanup: true };
  const storeLayer = Layer.effect(
    OperationalStore,
    Effect.map(OperationalStore, (inner) => ({
      ...inner,
      deleteUserData: (userId: string) =>
        Effect.suspend(() =>
          server.stopsAtCleanup
            ? Effect.andThen(Deferred.succeed(reached, undefined), Effect.never)
            : inner.deleteUserData(userId),
        ),
    })),
  ).pipe(Layer.provide(OperationalStoreMemory));
  const context = yield* Layer.build(buildMemoryAppLayer({ apiUrl, appUrl, storeLayer }));
  const shared = Layer.succeedContext(context);
  const { dispose, handler } = HttpRouter.toWebHandler(
    PealFullServerRoutes.pipe(Layer.provide(shared)),
    { disableLogger: true },
  );
  yield* Effect.addFinalizer(() => Effect.promise(dispose));
  const password = "StoppedCleanupPass!2026";
  const jar = new Rfc6265CookieJar();
  const post = (path: string, body: Readonly<Record<string, string>>) =>
    handler(
      new Request(`${apiUrl}${path}`, {
        body: JSON.stringify(body),
        headers: { "content-type": "application/json", cookie: jar.toHeader(), origin: appUrl },
        method: "POST",
      }),
    );
  const signUpRes = yield* Effect.promise(() =>
    post("/api/auth/sign-up/email", {
      email: "stopped-cleanup@peal.example",
      name: "Synthetic Person",
      password,
    }),
  );
  jar.applyResponse(signUpRes);
  const { user } = yield* decodeResponseJson(signUpRes, SignUpResponseSchema);
  const store = Context.get(context, OperationalStore);
  yield* store.upsertMembership({
    email: user.email,
    mfaEnabled: false,
    name: user.name,
    role: "editor",
    userId: user.id,
    workspaceId: "ws_shared_team",
  });

  return {
    cleanupReached: Deferred.await(reached),
    requestDeletion: () => post("/api/auth/delete-user", { password }),
    runCleanup: runUserCleanupOnce().pipe(Effect.provideContext(context)),
    server,
    store,
    userId: user.id,
  };
});

describe("account deletion survives a server stop", () => {
  it.effect("finishes the cleanup of an account when the server stopped after deleting it", () =>
    Effect.gen(function* () {
      const account = yield* makeDeletableAccount;
      // The response never comes: the server stops while it deletes the person's memberships.
      void account.requestDeletion();
      yield* account.cleanupReached;
      account.server.stopsAtCleanup = false;
      yield* TestClock.setTime(Date.now() + 61_000);

      const summary = yield* account.runCleanup;
      const memberships = yield* account.store.listMembershipsForUser(account.userId);
      expect(summary).toEqual({ cleanedUsers: 1, failedCleanups: 0 });
      expect(memberships).toEqual([]);
    }),
  );

  it.effect("leaves an account alone when its deletion never went through", () =>
    Effect.gen(function* () {
      const account = yield* makeDeletableAccount;
      account.server.stopsAtCleanup = false;
      yield* recordUserCleanup(account.store, account.userId, 0);

      const summary = yield* account.runCleanup;
      const memberships = yield* account.store.listMembershipsForUser(account.userId);
      const job = yield* account.store.getJob(`user_cleanup_${account.userId}`);
      expect(summary).toEqual({ cleanedUsers: 0, failedCleanups: 0 });
      expect(memberships).toHaveLength(1);
      // Nothing is left that would stop a later deletion from recording its own cleanup.
      expect(job).toBeNull();
    }),
  );
});

describe.skipIf(!postgresUrl)(
  "PostgreSQL OperationalStorePostgres + PealBetterAuth account deletion",
  () => {
    it.live(
      "rejects wrong password, blocks sole shared-workspace owner, and deletes user + memberships + API keys in Postgres",
      () =>
        Effect.gen(function* () {
          const dbUrl = postgresUrl;
          if (dbUrl === undefined || dbUrl.length === 0) {
            return;
          }

          const suffix = `${String(Date.now())}_${Math.random().toString(36).slice(2, 8)}`;
          const apiUrl = "https://api.peal.example";
          const appUrl = "https://app.peal.example";
          const config = ServerConfigTest({
            apiUrl,
            appUrl,
            billingEnabled: false,
            databaseUrl: Option.some(Redacted.make(dbUrl)),
          });
          const sqlLayer = makePostgresSqlLayer(Redacted.make(dbUrl));
          const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
          const runtimeHarness = makePealRuntimeInMemory();
          const payments = makePaymentProviderMemory();
          const adExec = makeAdExecutorMemory();

          const baseInfra = Layer.mergeAll(
            config,
            sqlLayer,
            fakeHttp,
            OperationalStorePostgres.pipe(Layer.provide(sqlLayer)),
            MailerMemory,
            PostHogServiceMemory,
            MediaStorageMemory,
            SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
            AdAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
          );
          const authAndVault = Layer.mergeAll(
            PealBetterAuthLive.pipe(Layer.provide(baseInfra)),
            TokenVaultLive.pipe(Layer.provide(baseInfra)),
          );
          const fullInfra = Layer.mergeAll(
            baseInfra,
            authAndVault,
            AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
            AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
          );
          const externals = Layer.mergeAll(
            SessionLive,
            ErasureCascadeLive,
            ReconnectAlertsLive,
            payments.layer,
            PublishDispatcherLive,
            adExec.layer,
          ).pipe(Layer.provide(fullInfra));
          const appLayer = Layer.mergeAll(
            fullInfra,
            externals,
            runtimeHarness.layer.pipe(Layer.provide(externals)),
          );

          const sharedContext = yield* Layer.build(appLayer);
          const sharedLayer = Layer.succeedContext(sharedContext);
          const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
          const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          yield* Effect.gen(function* () {
            const sql = yield* SqlClient;
            yield* ObjectHost.migrate(sql);
            const store = yield* OperationalStore;
            const betterAuth = yield* PealBetterAuth;

            const signUpPg = (
              email: string,
              { name, password }: { readonly name: string; readonly password: string },
            ) =>
              Effect.gen(function* () {
                const userJar = new Rfc6265CookieJar();
                const response = yield* Effect.promise(() =>
                  handler(
                    new Request(`${apiUrl}/api/auth/sign-up/email`, {
                      body: JSON.stringify({ email, name, password }),
                      headers: { "content-type": "application/json", origin: appUrl },
                      method: "POST",
                    }),
                  ),
                );
                expect(response.status).toBe(200);
                userJar.applyResponse(response);
                const body = yield* decodeResponseJson(response, SignUpResponseSchema);

                return { jar: userJar, password, user: body.user };
              });

            const password = "PgDeletePassword!2026";
            const workspaceId = `ws_pg_del_${suffix}`;
            const soloWorkspaceId = `ws_pg_solo_${suffix}`;

            const alice = yield* signUpPg(`pg-delete-${suffix}@peal.example`, {
              name: "PG Delete Tester",
              password,
            });
            const sibling = yield* signUpPg(`pg-sibling-${suffix}@peal.example`, {
              name: "PG Sibling Editor",
              password: "PgSiblingPass!2026",
            });
            const user = alice.user;
            const siblingUserId = sibling.user.id;

            const keyHash = yield* sha256Hex(`peal_sk_pg_${suffix}`);
            const siblingKeyHash = yield* sha256Hex(`peal_sk_pg_sibling_${suffix}`);
            yield* store.upsertMembership({
              email: user.email,
              mfaEnabled: false,
              name: user.name,
              role: "owner",
              userId: user.id,
              workspaceId,
            });
            yield* store.upsertMembership({
              email: user.email,
              mfaEnabled: false,
              name: user.name,
              role: "owner",
              userId: user.id,
              workspaceId: soloWorkspaceId,
            });
            yield* store.upsertMembership({
              email: sibling.user.email,
              mfaEnabled: false,
              name: sibling.user.name,
              role: "editor",
              userId: siblingUserId,
              workspaceId,
            });
            yield* store.saveApiKey({
              createdAtIso: "2026-12-17T00:00:00.000Z",
              id: `key_pg_${suffix}`,
              lastUsedAtIso: null,
              name: "PG User Key",
              prefix: "peal_sk_pg_",
              revoked: false,
              role: "owner",
              scopes: ["workspace:read"],
              secretHash: keyHash,
              userId: user.id,
              workspaceId,
            });
            yield* store.saveApiKey({
              createdAtIso: "2026-12-17T00:00:00.000Z",
              id: `key_pg_sibling_${suffix}`,
              lastUsedAtIso: null,
              name: "PG Sibling Key",
              prefix: "peal_sk_sib",
              revoked: false,
              role: "editor",
              scopes: ["workspace:read"],
              secretHash: siblingKeyHash,
              userId: siblingUserId,
              workspaceId,
            });

            // Enroll TOTP 2FA, OAuth access token, and SAML providers on Postgres to verify
            // FK cascade cleanup AND SAML provider ownership transfer to co-owner.
            const pg2faRes = yield* Effect.promise(() =>
              handler(
                new Request(`${apiUrl}/api/auth/two-factor/enable`, {
                  body: JSON.stringify({ password }),
                  headers: {
                    "content-type": "application/json",
                    cookie: alice.jar.toHeader(),
                    origin: appUrl,
                  },
                  method: "POST",
                }),
              ),
            );
            expect(pg2faRes.status).toBe(200);

            const pgClient = yield* betterAuth.registerOAuthApp({
              name: `PG Cleanup Client ${suffix}`,
              redirectUri: "https://client.peal.example/callback",
              scopes: ["workspace:read"],
            });
            const pgOAuthToken = `peal_pg_oauth_${suffix}`;
            const pgOAuthHash = yield* sha256Base64UrlUnpadded(pgOAuthToken);
            yield* Effect.promise(async () => {
              const context = await betterAuth.auth.$context;
              const grantedAt = new Date();
              await context.adapter.create({
                data: {
                  clientId: pgClient.clientId,
                  createdAt: grantedAt,
                  referenceId: workspaceId,
                  scopes: ["workspace:read"],
                  updatedAt: grantedAt,
                  userId: user.id,
                },
                model: "oauthConsent",
              });
              await context.adapter.create({
                data: {
                  clientId: pgClient.clientId,
                  createdAt: grantedAt,
                  expiresAt: new Date(Date.now() + 3_600_000),
                  referenceId: workspaceId,
                  resources: [`${apiUrl}/api/mcp`],
                  scopes: ["workspace:read"],
                  token: pgOAuthHash,
                  userId: user.id,
                },
                model: "oauthAccessToken",
              });
            });

            const sharedSamlProviderId = `saml_pg_shared_${suffix}`;
            const soloSamlProviderId = `saml_pg_solo_${suffix}`;
            yield* betterAuth.registerSamlProvider({
              acsUrl: `${apiUrl}/api/auth/sso/saml2/callback/${sharedSamlProviderId}`,
              certificate: "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----",
              domain: `pg-shared-${suffix}.peal.example`,
              domainVerified: true,
              entityId: `${apiUrl}/saml/${workspaceId}`,
              entryPoint: "https://idp.pg-shared.peal.example/sso",
              issuer: "https://idp.pg-shared.peal.example",
              ownerUserId: user.id,
              providerId: sharedSamlProviderId,
              workspaceId,
            });
            yield* betterAuth.registerSamlProvider({
              acsUrl: `${apiUrl}/api/auth/sso/saml2/callback/${soloSamlProviderId}`,
              certificate: "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----",
              domain: `pg-solo-${suffix}.peal.example`,
              domainVerified: true,
              entityId: `${apiUrl}/saml/${soloWorkspaceId}`,
              entryPoint: "https://idp.pg-solo.peal.example/sso",
              issuer: "https://idp.pg-solo.peal.example",
              ownerUserId: user.id,
              providerId: soloSamlProviderId,
              workspaceId: soloWorkspaceId,
            });

            // Wrong password rejected
            const wrongRes = yield* Effect.promise(() =>
              handler(
                new Request(`${apiUrl}/api/auth/delete-user`, {
                  body: JSON.stringify({ password: "WrongPassword!999" }),
                  headers: {
                    "content-type": "application/json",
                    cookie: alice.jar.toHeader(),
                    origin: appUrl,
                  },
                  method: "POST",
                }),
              ),
            );
            expect(wrongRes.status).toBe(400);
            const membershipsAfterWrong = yield* store.listMembershipsForUser(user.id);
            expect(membershipsAfterWrong.length).toBe(2);

            // Sole owner of shared workspace rejected with 409
            const soleOwnerRes = yield* Effect.promise(() =>
              handler(
                new Request(`${apiUrl}/api/auth/delete-user`, {
                  body: JSON.stringify({ password }),
                  headers: {
                    "content-type": "application/json",
                    cookie: alice.jar.toHeader(),
                    origin: appUrl,
                  },
                  method: "POST",
                }),
              ),
            );
            expect(soleOwnerRes.status).toBe(409);
            const membershipsAfterSole = yield* store.listMembershipsForUser(user.id);
            expect(membershipsAfterSole.length).toBe(2);

            // Promote sibling to co-owner of `workspaceId` — Alice is still the sole owner of `soloWorkspaceId`,
            // so deletion MUST still return 409 until `soloWorkspaceId` is erased.
            yield* store.upsertMembership({
              email: sibling.user.email,
              mfaEnabled: false,
              name: "PG Sibling Owner",
              role: "owner",
              userId: siblingUserId,
              workspaceId,
            });

            const stillSolePgRes = yield* Effect.promise(() =>
              handler(
                new Request(`${apiUrl}/api/auth/delete-user`, {
                  body: JSON.stringify({ password }),
                  headers: {
                    "content-type": "application/json",
                    cookie: alice.jar.toHeader(),
                    origin: appUrl,
                  },
                  method: "POST",
                }),
              ),
            );
            expect(stillSolePgRes.status).toBe(409);
            const stillSolePgBody = yield* decodeResponseJson(stillSolePgRes, ErrorBodySchema);
            expect(stillSolePgBody.code).toBe("SOLE_WORKSPACE_OWNER");
            expect((yield* store.listMembershipsForUser(user.id)).length).toBe(2);

            yield* eraseWorkspaceCascade({ workspaceId: soloWorkspaceId });

            // Right password succeeds: removes memberships + revokes API key, cascades 2FA/OAuth/solo SAML,
            // and preserves shared workspace SAML by transferring ownership to sibling co-owner.
            const preDeleteCookie = alice.jar.toHeader();
            const deleteRes = yield* Effect.promise(() =>
              handler(
                new Request(`${apiUrl}/api/auth/delete-user`, {
                  body: JSON.stringify({ password }),
                  headers: {
                    "content-type": "application/json",
                    cookie: preDeleteCookie,
                    origin: appUrl,
                  },
                  method: "POST",
                }),
              ),
            );
            expect(deleteRes.status).toBe(200);
            const membershipsAfterDelete = yield* store.listMembershipsForUser(user.id);
            expect(membershipsAfterDelete).toEqual([]);
            const deletedKeyAfter = yield* store.findApiKeyByHash(keyHash);
            expect(deletedKeyAfter?.revoked).toBe(true);
            const siblingMembershipsAfter = yield* store.listMembershipsForUser(siblingUserId);
            expect(siblingMembershipsAfter.length).toBe(1);
            const siblingKeyAfter = yield* store.findApiKeyByHash(siblingKeyHash);
            expect(siblingKeyAfter?.revoked).toBe(false);

            const pgPluginRowsAfter = yield* Effect.promise(async () => {
              const context = await betterAuth.auth.$context;
              const sharedSaml = await context.adapter.findOne<{ readonly userId: string }>({
                model: "ssoProvider",
                where: [{ field: "providerId", value: sharedSamlProviderId }],
              });
              const soloSaml = await context.adapter.findOne<{ readonly userId: string }>({
                model: "ssoProvider",
                where: [{ field: "providerId", value: soloSamlProviderId }],
              });
              const twoFactorRow = await context.adapter.findOne({
                model: "twoFactor",
                where: [{ field: "userId", value: user.id }],
              });
              return { sharedSaml, soloSaml, twoFactorRow };
            });
            expect(pgPluginRowsAfter.sharedSaml?.userId).toBe(siblingUserId);
            expect(pgPluginRowsAfter.soloSaml).toBeNull();
            expect(pgPluginRowsAfter.twoFactorRow).toBeNull();
            const pgOAuthAfter = yield* betterAuth.verifyOAuthBearer(pgOAuthToken);
            expect(pgOAuthAfter.active).toBe(false);

            const sessionAfterRes = yield* Effect.promise(() =>
              handler(
                new Request(`${apiUrl}/api/session`, {
                  headers: { cookie: preDeleteCookie, origin: appUrl },
                }),
              ),
            );
            const sessionAfter = yield* decodeResponseJson(sessionAfterRes, SessionResponseSchema);
            expect(sessionAfter.authenticated).toBe(false);

            // Concurrent co-owner deletion race in real Postgres 18:
            // Advisory locks MUST serialize simultaneous co-owner deletions so Carol is never left ownerless.
            const raceWsId = `ws_pg_race_${suffix}`;
            const raceOwnerA = yield* signUpPg(`pg-race-a-${suffix}@peal.example`, {
              name: "PG Race Owner A",
              password: "PgRaceOwnerA!2026",
            });
            const raceOwnerB = yield* signUpPg(`pg-race-b-${suffix}@peal.example`, {
              name: "PG Race Owner B",
              password: "PgRaceOwnerB!2026",
            });
            const raceEditorC = yield* signUpPg(`pg-race-c-${suffix}@peal.example`, {
              name: "PG Race Editor C",
              password: "PgRaceEditorC!2026",
            });
            yield* store.upsertMembership({
              email: raceOwnerA.user.email,
              mfaEnabled: false,
              name: raceOwnerA.user.name,
              role: "owner",
              userId: raceOwnerA.user.id,
              workspaceId: raceWsId,
            });
            yield* store.upsertMembership({
              email: raceOwnerB.user.email,
              mfaEnabled: false,
              name: raceOwnerB.user.name,
              role: "owner",
              userId: raceOwnerB.user.id,
              workspaceId: raceWsId,
            });
            yield* store.upsertMembership({
              email: raceEditorC.user.email,
              mfaEnabled: false,
              name: raceEditorC.user.name,
              role: "editor",
              userId: raceEditorC.user.id,
              workspaceId: raceWsId,
            });

            const [raceResA, raceResB] = yield* Effect.promise(() =>
              Promise.all([
                handler(
                  new Request(`${apiUrl}/api/auth/delete-user`, {
                    body: JSON.stringify({ password: raceOwnerA.password }),
                    headers: {
                      "content-type": "application/json",
                      cookie: raceOwnerA.jar.toHeader(),
                      origin: appUrl,
                    },
                    method: "POST",
                  }),
                ),
                handler(
                  new Request(`${apiUrl}/api/auth/delete-user`, {
                    body: JSON.stringify({ password: raceOwnerB.password }),
                    headers: {
                      "content-type": "application/json",
                      cookie: raceOwnerB.jar.toHeader(),
                      origin: appUrl,
                    },
                    method: "POST",
                  }),
                ),
              ]),
            );
            expect(
              [raceResA.status, raceResB.status].toSorted((left, right) => left - right),
            ).toEqual([200, 409]);
            const raceMembersAfter = yield* store.listWorkspaceMembers(raceWsId);
            expect(raceMembersAfter.filter((member) => member.role === "owner").length).toBe(1);
            expect(raceMembersAfter.some((member) => member.userId === raceEditorC.user.id)).toBe(
              true,
            );

            // Postgres sole-owner exemption when a `kind = 'erasure'` job exists for the workspace
            const erasingWsId = `ws_pg_erasing_${suffix}`;
            const erasingOwner = yield* signUpPg(`pg-erasing-${suffix}@peal.example`, {
              name: "PG Erasing Owner",
              password: "PgErasingPass!2026",
            });
            yield* store.upsertMembership({
              email: erasingOwner.user.email,
              mfaEnabled: false,
              name: erasingOwner.user.name,
              role: "owner",
              userId: erasingOwner.user.id,
              workspaceId: erasingWsId,
            });
            const blockedBeforeErasureJob = yield* Effect.promise(() =>
              handler(
                new Request(`${apiUrl}/api/auth/delete-user`, {
                  body: JSON.stringify({ password: erasingOwner.password }),
                  headers: {
                    "content-type": "application/json",
                    cookie: erasingOwner.jar.toHeader(),
                    origin: appUrl,
                  },
                  method: "POST",
                }),
              ),
            );
            expect(blockedBeforeErasureJob.status).toBe(409);

            yield* store.enqueueJob({
              fingerprint: null,
              id: `erasure_${erasingWsId}`,
              kind: "erasure",
              maxAttempts: 5,
              payloadJson: JSON.stringify({ workspaceId: erasingWsId }),
              runAtMs: Date.now() + 60_000,
              targetRef: erasingWsId,
              workspaceId: erasingWsId,
            });
            const allowedWithErasureJob = yield* Effect.promise(() =>
              handler(
                new Request(`${apiUrl}/api/auth/delete-user`, {
                  body: JSON.stringify({ password: erasingOwner.password }),
                  headers: {
                    "content-type": "application/json",
                    cookie: erasingOwner.jar.toHeader(),
                    origin: appUrl,
                  },
                  method: "POST",
                }),
              ),
            );
            expect(allowedWithErasureJob.status).toBe(200);
            const erasingOwnerMembershipsAfter = yield* store.listMembershipsForUser(
              erasingOwner.user.id,
            );
            expect(erasingOwnerMembershipsAfter).toEqual([]);

            // Clean up synthetic test workspace rows & SAML provider
            yield* betterAuth.disableSamlProvider(sharedSamlProviderId);
            yield* betterAuth.revokeOAuthClient(pgClient.clientId);
            yield* store.deleteWorkspaceData(workspaceId);
            yield* store.deleteWorkspaceData(soloWorkspaceId);
            yield* store.deleteWorkspaceData(raceWsId);
            yield* store.deleteWorkspaceData(erasingWsId);
          }).pipe(Effect.provide(sharedLayer));
        }),
    );
  },
);
