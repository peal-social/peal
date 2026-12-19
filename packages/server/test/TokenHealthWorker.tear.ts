import { EffectHostScheduler, seededTracer, seededWebCrypto } from "@anomaly/tear/host/effect";
import type { Choice } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import {
  ConnectSocialAccount,
  CreateWorkspace,
  DisconnectSocialAccount,
  PealApi,
  RefreshSocialAccountToken,
} from "@peal/domain";
import { AdAccountId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import type * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Tracer from "effect/Tracer";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import type { ServerConfig } from "../src/config/ServerConfig.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { Mailer, MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttp, validateOutboundUrl } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { runTokenHealthOnce } from "../src/workers/TokenHealthWorker.ts";

type AccountKey = "soc_x" | "soc_yt" | "ad_google";
type ProviderMode = "ok" | "transient_429" | "transient_once_503" | "permanent_401";

type Act =
  | { readonly op: "sweep"; readonly worker: "w1" | "w2" }
  | { readonly account: AccountKey; readonly mode: ProviderMode; readonly op: "setMode" }
  | { readonly account: AccountKey; readonly op: "disconnect" }
  | { readonly account: AccountKey; readonly op: "reconnect"; readonly revokeOld: boolean }
  | { readonly account: AccountKey; readonly op: "externalRotate" }
  | { readonly deltaMs: number; readonly op: "advanceTime" };

const AccountKeySchema = Schema.Literals(["soc_x", "soc_yt", "ad_google"]);

const TokenVersionSchema = Schema.Struct({
  gen: Schema.Int,
  rot: Schema.Int,
});
type TokenVersion = typeof TokenVersionSchema.Type;

const ReplySchema = Schema.Union([
  Schema.Struct({
    adAccountsAlerted: Schema.Int,
    expiredCount: Schema.Int,
    expiringSoonCount: Schema.Int,
    kind: Schema.Literal("sweep"),
    refreshedCount: Schema.Int,
    refreshFailedCount: Schema.Int,
    scannedCount: Schema.Int,
    worker: Schema.String,
  }),
  Schema.Struct({
    account: AccountKeySchema,
    kind: Schema.Literal("modeSet"),
    mode: Schema.Literals(["ok", "transient_429", "transient_once_503", "permanent_401"]),
  }),
  Schema.Struct({
    account: AccountKeySchema,
    kind: Schema.Literal("disconnected"),
  }),
  Schema.Struct({
    account: AccountKeySchema,
    gen: Schema.Int,
    kind: Schema.Literal("reconnected"),
    revokeOld: Schema.Boolean,
  }),
  Schema.Struct({
    account: AccountKeySchema,
    applied: Schema.Boolean,
    kind: Schema.Literal("externalRotated"),
    version: Schema.NullOr(TokenVersionSchema),
  }),
  Schema.Struct({
    deltaMs: Schema.Int,
    kind: Schema.Literal("timeAdvanced"),
    nowMs: Schema.Int,
  }),
]);
type Reply = typeof ReplySchema.Type;

interface VaultAccountSnap {
  readonly expiresAtMs: number | null;
  readonly hasRefreshToken: boolean;
  readonly present: boolean;
  readonly version: TokenVersion | null;
}

interface DomainSocialSnap {
  readonly status: "absent" | "active" | "disconnected" | "expiringSoon" | "needsReconnect";
  readonly tokenExpiresAtMs: number | null;
}

interface EmailAuditEntry {
  readonly account: AccountKey | null;
  readonly alertBucketKey: string | null;
  readonly disconnectedAtSend: boolean;
  readonly idempotencyKey: string | null;
  readonly leakedSecret: boolean;
  readonly sentAtMs: number;
  readonly source: "policy" | "worker";
  readonly vaultHealthyAtSend: boolean;
}

interface Snap {
  readonly doubleBurnEvents: readonly string[];
  readonly emails: readonly EmailAuditEntry[];
  readonly expectedDisconnected: Readonly<Record<AccountKey, boolean>>;
  readonly expectedHighWater: Readonly<Record<AccountKey, TokenVersion>>;
  readonly nowMs: number;
  readonly prematureRefreshEvents: readonly string[];
  readonly providerModes: Readonly<Record<AccountKey, ProviderMode>>;
  readonly socialDomain: Readonly<Record<"soc_x" | "soc_yt", DomainSocialSnap>>;
  readonly vault: Readonly<Record<AccountKey, VaultAccountSnap>>;
}

interface State {
  sweepCount: number;
}

interface AccountProviderState {
  readonly burnedSingleUseTokens: Set<string>;
  currentGen: number;
  mode: ProviderMode;
  readonly nextRotByGen: Map<number, number>;
  readonly revokedGens: Set<number>;
}

const WORKSPACE_ID = WorkspaceId.make("ws_tear");
const OWNER_USER_ID = UserId.make("usr_owner");
const OWNER_EMAIL = "owner@tear.example";
const OWNER_SESSION_TOKEN = "sess_owner_tear";
const PERSON_SESSION_TOKEN = "sess_person_tear";
const SOC_X_ID = SocialAccountId.make("soc_x");
const SOC_YT_ID = SocialAccountId.make("soc_yt");
const AD_GOOGLE_ID = AdAccountId.make("ad_google");

const BASE_EPOCH_MS = 1_767_225_600_000; // 2026-01-01T00:00:00Z
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const ALERT_COOLDOWN_MS = 72 * HOUR_MS;

const ACCOUNTS: readonly AccountKey[] = ["soc_x", "soc_yt", "ad_google"];
const SOCIAL_ACCOUNTS: readonly ("soc_x" | "soc_yt")[] = ["soc_x", "soc_yt"];

const LEAD_WINDOW_MS: Readonly<Record<AccountKey, number>> = {
  ad_google: 30 * MINUTE_MS,
  soc_x: 45 * MINUTE_MS,
  soc_yt: 30 * MINUTE_MS,
};

const REFRESH_TTL_SEC: Readonly<Record<AccountKey, number>> = {
  ad_google: 3600,
  soc_x: 7200,
  soc_yt: 3600,
};

const makeAccessToken = (account: AccountKey, gen: number, rot: number): string =>
  `acc_${account}_g${String(gen)}_r${String(rot)}`;

const makeRefreshToken = (account: AccountKey, gen: number, rot: number): string =>
  `ref_${account}_g${String(gen)}_r${String(rot)}`;

const parseTokenVersion = (
  token: string,
): { readonly account: AccountKey; readonly version: TokenVersion } | null => {
  const match = /^(?:acc|ref)_(soc_x|soc_yt|ad_google)_g(\d+)_r(\d+)$/u.exec(token.trim());
  if (match === null) {
    return null;
  }

  const rawAccount = match[1];
  const rawGen = match[2];
  const rawRot = match[3];
  if (rawAccount === undefined || rawGen === undefined || rawRot === undefined) {
    return null;
  }

  const decodedAccount = Schema.decodeUnknownOption(AccountKeySchema)(rawAccount);
  if (Option.isNone(decodedAccount)) {
    return null;
  }

  return {
    account: decodedAccount.value,
    version: {
      gen: Number(rawGen),
      rot: Number(rawRot),
    },
  };
};

const compareVersion = (left: TokenVersion, right: TokenVersion): number => {
  if (left.gen !== right.gen) {
    return left.gen - right.gen;
  }

  return left.rot - right.rot;
};

const extractRefreshTokenFromBodyText = (text: string): string | null => {
  if (text.length === 0) {
    return null;
  }

  const params = new URLSearchParams(text);
  const refresh = params.get("refresh_token");

  return refresh !== null && refresh.trim().length > 0 ? refresh.trim() : null;
};

const readRequestBodyText = (body: HttpBody.HttpBody): string => {
  if (body._tag === "Uint8Array") {
    return new TextDecoder().decode(body.body);
  }

  return "";
};

const detectAccountFromEmail = (
  handle: string,
  idempotencyKey: string | undefined,
): AccountKey | null => {
  const haystack = `${handle} ${idempotencyKey ?? ""}`;
  if (haystack.includes("soc_x") || haystack.includes("@tear_x")) {
    return "soc_x";
  }
  if (haystack.includes("soc_yt") || haystack.includes("@tear_yt")) {
    return "soc_yt";
  }
  if (haystack.includes("ad_google") || haystack.includes("1112223333")) {
    return "ad_google";
  }

  return null;
};

const extractAlertBucketKey = (idempotencyKey: string | undefined): string | null => {
  if (idempotencyKey === undefined) {
    return null;
  }

  const adMatch = /^((?:ad-expired|ad-expiring):[^:]+:\d+)-/u.exec(idempotencyKey);
  if (adMatch !== null && adMatch[1] !== undefined) {
    return adMatch[1];
  }

  const socialMatch = /^(token-expiring-3d-[^-]+-\d+)-/u.exec(idempotencyKey);
  if (socialMatch !== null && socialMatch[1] !== undefined) {
    return socialMatch[1];
  }

  return null;
};

type AppEnv =
  | OperationalStore
  | AuthService
  | typeof PealApi.Client.Identifier
  | Mailer
  | ServerConfig
  | TokenVault
  | PublicHttp;

interface WorkerApp {
  readonly context: Context.Context<AppEnv>;
  readonly domainControl: ReturnType<typeof makePealRuntimeInMemory>["control"];
  readonly doubleBurnEvents: string[];
  readonly emailAudit: EmailAuditEntry[];
  readonly expectedDisconnected: Record<AccountKey, boolean>;
  readonly expectedHighWater: Record<AccountKey, TokenVersion>;
  readonly issuedSecrets: Set<string>;
  readonly lifecycleLocks: Readonly<Record<AccountKey, Semaphore.Semaphore>>;
  readonly originalCrypto: Crypto;
  readonly ownerHeaders: Headers.Headers;
  readonly prematureRefreshEvents: string[];
  readonly provider: Readonly<Record<AccountKey, AccountProviderState>>;
  readonly runtime: ManagedRuntime.ManagedRuntime<AppEnv, never>;
  readonly scheduler: EffectHostScheduler;
}

const PLANTED_BUG = "alert-cooldown-ignored";

const makeInitialProviderState = (): Readonly<Record<AccountKey, AccountProviderState>> => ({
  ad_google: {
    burnedSingleUseTokens: new Set<string>(),
    currentGen: 1,
    mode: "ok",
    nextRotByGen: new Map<number, number>([[1, 0]]),
    revokedGens: new Set<number>(),
  },
  soc_x: {
    burnedSingleUseTokens: new Set<string>(),
    currentGen: 1,
    mode: "ok",
    nextRotByGen: new Map<number, number>([[1, 0]]),
    revokedGens: new Set<number>(),
  },
  soc_yt: {
    burnedSingleUseTokens: new Set<string>(),
    currentGen: 1,
    mode: "ok",
    nextRotByGen: new Map<number, number>([[1, 0]]),
    revokedGens: new Set<number>(),
  },
});

const makeOperationalStoreLayer = (plantCooldownBug: boolean): Layer.Layer<OperationalStore> => {
  if (!plantCooldownBug) {
    return OperationalStoreMemory;
  }

  return Layer.effect(
    OperationalStore,
    Effect.gen(function* () {
      const base = yield* OperationalStore;

      return {
        ...base,
        // Planted bug: ignores the 72h alert cooldown window and re-alerts on every sweep.
        recordTokenAlertIfNew: () => Effect.succeed(true),
      };
    }),
  ).pipe(Layer.provide(OperationalStoreMemory));
};

const makeAuditedMailerLayer = (
  emailAudit: EmailAuditEntry[],
  issuedSecrets: Set<string>,
): Layer.Layer<Mailer, never, OperationalStore> =>
  Layer.effect(
    Mailer,
    Effect.gen(function* () {
      const base = yield* Mailer;
      const store = yield* OperationalStore;

      return {
        getSentEmails: base.getSentEmails,
        send: Effect.fn(function* (input) {
          const sentAtMs = yield* Clock.currentTimeMillis;
          const record = yield* base.send(input);
          const handle =
            input.email.kind === "accountReconnectRequired" ? input.email.connectionHandle : "";
          const account = detectAccountFromEmail(handle, input.idempotencyKey);
          const row =
            account !== null
              ? yield* store.getEncryptedToken(account).pipe(Effect.orElseSucceed(() => null))
              : null;
          const disconnectedAtSend = account !== null && row === null;
          const vaultHealthyAtSend =
            account !== null &&
            row !== null &&
            (row.expiresAtMs === null || row.expiresAtMs > sentAtMs + LEAD_WINDOW_MS[account]);
          const renderedAll = `${record.rendered.subject}\n${record.rendered.text}\n${record.rendered.html}`;
          let leakedSecret = false;
          for (const secret of issuedSecrets) {
            if (renderedAll.includes(secret)) {
              leakedSecret = true;
              break;
            }
          }

          const source: "policy" | "worker" =
            input.idempotencyKey !== undefined && input.idempotencyKey.startsWith("reconnect-")
              ? "policy"
              : "worker";

          emailAudit.push({
            account,
            alertBucketKey: extractAlertBucketKey(input.idempotencyKey),
            disconnectedAtSend,
            idempotencyKey: input.idempotencyKey ?? null,
            leakedSecret,
            sentAtMs,
            source,
            vaultHealthyAtSend,
          });

          return record;
        }),
      };
    }),
  ).pipe(Layer.provide(MailerMemory));

const makeFakeOAuthPublicHttpLayer = (
  provider: Readonly<Record<AccountKey, AccountProviderState>>,
  doubleBurnEvents: string[],
  prematureRefreshEvents: string[],
  issuedSecrets: Set<string>,
): Layer.Layer<PublicHttp, never, TokenVault> =>
  Layer.effect(
    PublicHttp,
    Effect.gen(function* () {
      const vault = yield* TokenVault;

      const client = HttpClient.make((request) =>
        Effect.gen(function* () {
          yield* validateOutboundUrl(request.url).pipe(
            Effect.mapError(
              (err) =>
                new HttpClientError.HttpClientError({
                  reason: new HttpClientError.InvalidUrlError({ cause: err, request }),
                }),
            ),
          );

          const nowAtEntryMs = yield* Clock.currentTimeMillis;
          const bodyText = readRequestBodyText(request.body);
          const presentedRefresh = extractRefreshTokenFromBodyText(bodyText);
          const parsedAtEntry =
            presentedRefresh !== null ? parseTokenVersion(presentedRefresh) : null;

          if (parsedAtEntry !== null && parsedAtEntry.account === "soc_x") {
            const currentStored = yield* vault
              .getSocialCredential(SOC_X_ID, { platform: "x", workspaceId: WORKSPACE_ID })
              .pipe(Effect.orElseSucceed(() => null));
            if (
              currentStored !== null &&
              currentStored.refreshToken !== null &&
              Redacted.value(currentStored.refreshToken) === presentedRefresh &&
              currentStored.expiresAtMs !== null &&
              currentStored.expiresAtMs > nowAtEntryMs + LEAD_WINDOW_MS.soc_x
            ) {
              prematureRefreshEvents.push(
                `${String(presentedRefresh)}@${String(nowAtEntryMs)}<exp:${String(currentStored.expiresAtMs)}`,
              );
            }
          }

          // Yield across scheduling points to expose genuine in-flight OAuth network interleavings.
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;

          const reply = (status: number, body: string): HttpClientResponse.HttpClientResponse => {
            const res = HttpClientResponse.fromWeb(
              request,
              new Response(body, {
                headers: { "content-type": "application/json" },
                status,
              }),
            );
            // Keep response body reads pure Effects so EffectHostScheduler never races untracked stream Promises.
            Object.defineProperty(res, "text", {
              configurable: true,
              value: Effect.succeed(body),
            });

            return res;
          };

          if (presentedRefresh === null) {
            return reply(400, JSON.stringify({ error: "invalid_request" }));
          }

          if (parsedAtEntry === null) {
            return reply(401, JSON.stringify({ error: "invalid_grant" }));
          }

          const state = provider[parsedAtEntry.account];

          if (state.revokedGens.has(parsedAtEntry.version.gen)) {
            yield* Effect.yieldNow;

            return reply(
              401,
              JSON.stringify({ error: "invalid_grant", error_description: "Token revoked" }),
            );
          }

          if (
            parsedAtEntry.account === "soc_x" &&
            state.burnedSingleUseTokens.has(presentedRefresh)
          ) {
            doubleBurnEvents.push(`${parsedAtEntry.account}:${presentedRefresh}`);
            yield* Effect.yieldNow;

            return reply(
              400,
              JSON.stringify({ error: "invalid_grant", error_description: "Refresh token reused" }),
            );
          }

          if (state.mode === "permanent_401") {
            yield* Effect.yieldNow;

            return reply(
              401,
              JSON.stringify({ error: "invalid_grant", error_description: "Revoked at provider" }),
            );
          }

          if (state.mode === "transient_429") {
            yield* Effect.yieldNow;

            return reply(429, JSON.stringify({ error: "rate_limit_exceeded" }));
          }

          if (state.mode === "transient_once_503") {
            state.mode = "ok";
            yield* Effect.yieldNow;

            return reply(503, JSON.stringify({ error: "temporarily_unavailable" }));
          }

          if (parsedAtEntry.account === "soc_x") {
            state.burnedSingleUseTokens.add(presentedRefresh);
          }

          const prevRot =
            state.nextRotByGen.get(parsedAtEntry.version.gen) ?? parsedAtEntry.version.rot;
          const nextRot = Math.max(prevRot, parsedAtEntry.version.rot) + 1;
          state.nextRotByGen.set(parsedAtEntry.version.gen, nextRot);

          const nextAccess = makeAccessToken(
            parsedAtEntry.account,
            parsedAtEntry.version.gen,
            nextRot,
          );
          issuedSecrets.add(nextAccess);

          const nextRefresh =
            parsedAtEntry.account === "soc_x"
              ? makeRefreshToken(parsedAtEntry.account, parsedAtEntry.version.gen, nextRot)
              : undefined;
          if (nextRefresh !== undefined) {
            issuedSecrets.add(nextRefresh);
          }

          // Yield again after provider rotation so reconnect/disconnect can race vault persistence.
          yield* Effect.yieldNow;

          return reply(
            200,
            JSON.stringify({
              access_token: nextAccess,
              expires_in: REFRESH_TTL_SEC[parsedAtEntry.account],
              ...(nextRefresh !== undefined ? { refresh_token: nextRefresh } : {}),
            }),
          );
        }),
      );

      return {
        client,
        clientWithPolicy: () => client,
        execute: (request) => client.execute(request),
        executeWithPolicy: (request) => client.execute(request),
      };
    }),
  );

const seedInitialState = (app: WorkerApp): Effect.Effect<void, unknown, AppEnv> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const vault = yield* TokenVault;
    const nowMs = yield* Clock.currentTimeMillis;

    yield* auth.registerSession({
      email: OWNER_EMAIL,
      emailVerified: true,
      secondFactor: true,
      token: PERSON_SESSION_TOKEN,
      userId: OWNER_USER_ID,
    });

    yield* auth.registerSession({
      email: OWNER_EMAIL,
      emailVerified: true,
      role: "owner",
      secondFactor: true,
      token: OWNER_SESSION_TOKEN,
      userId: OWNER_USER_ID,
      workspaceId: WORKSPACE_ID,
    });

    yield* store.upsertMembership({
      email: OWNER_EMAIL,
      mfaEnabled: true,
      name: "Tear Owner",
      role: "owner",
      userId: OWNER_USER_ID,
      workspaceId: WORKSPACE_ID,
    });

    const personHeaders = Headers.fromInput({
      authorization: `Bearer ${PERSON_SESSION_TOKEN}`,
    });

    yield* peal.CreateWorkspace(
      new CreateWorkspace({
        name: "Tear Token Health",
        ownerId: OWNER_USER_ID,
        slug: "tear-token-health",
        timeZone: TimeZone.make("UTC"),
        workspaceId: WORKSPACE_ID,
      }),
      { headers: personHeaders },
    );

    const socXExp = nowMs + 10 * MINUTE_MS;
    const socYtExp = nowMs - 5 * MINUTE_MS;
    const adGoogleExp = nowMs + 10 * MINUTE_MS;

    const socXAcc = makeAccessToken("soc_x", 1, 0);
    const socXRef = makeRefreshToken("soc_x", 1, 0);
    const socYtAcc = makeAccessToken("soc_yt", 1, 0);
    const socYtRef = makeRefreshToken("soc_yt", 1, 0);
    const adAcc = makeAccessToken("ad_google", 1, 0);
    const adRef = makeRefreshToken("ad_google", 1, 0);

    for (const secret of [socXAcc, socXRef, socYtAcc, socYtRef, adAcc, adRef]) {
      app.issuedSecrets.add(secret);
    }

    yield* peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: "Tear X",
        externalAccountId: "x_ext_tear",
        handle: "@tear_x",
        loginKind: null,
        platform: "x",
        socialAccountId: SOC_X_ID,
        tokenExpiresAt: DateTime.makeUnsafe(socXExp),
        vaultRef: `vault:${WORKSPACE_ID}:${SOC_X_ID}`,
        workspaceId: WORKSPACE_ID,
      }),
      { headers: app.ownerHeaders },
    );

    yield* peal.ConnectSocialAccount(
      new ConnectSocialAccount({
        displayName: "Tear YouTube",
        externalAccountId: "yt_ext_tear",
        handle: "@tear_yt",
        loginKind: null,
        platform: "youtube",
        socialAccountId: SOC_YT_ID,
        tokenExpiresAt: DateTime.makeUnsafe(socYtExp),
        vaultRef: `vault:${WORKSPACE_ID}:${SOC_YT_ID}`,
        workspaceId: WORKSPACE_ID,
      }),
      { headers: app.ownerHeaders },
    );

    yield* vault.storeSocialCredential({
      accountRefId: SOC_X_ID,
      credentials: {
        accessToken: Redacted.make(socXAcc),
        externalAccountId: "x_ext_tear",
        handle: "@tear_x",
      },
      expiresAtMs: socXExp,
      platform: "x",
      refreshToken: Redacted.make(socXRef),
      scopes: "tweet.read tweet.write offline.access",
      workspaceId: WORKSPACE_ID,
      xAnalyticsOptIn: true,
    });

    yield* vault.storeSocialCredential({
      accountRefId: SOC_YT_ID,
      credentials: {
        accessToken: Redacted.make(socYtAcc),
        externalAccountId: "yt_ext_tear",
        handle: "@tear_yt",
      },
      expiresAtMs: socYtExp,
      platform: "youtube",
      refreshToken: Redacted.make(socYtRef),
      scopes: "https://www.googleapis.com/auth/youtube.upload",
      workspaceId: WORKSPACE_ID,
      xAnalyticsOptIn: false,
    });

    yield* vault.storeAdCredential({
      accountRefId: AD_GOOGLE_ID,
      credentials: {
        accessToken: Redacted.make(adAcc),
        externalAccountId: "1112223333",
        loginCustomerId: "9998887777",
      },
      expiresAtMs: adGoogleExp,
      network: "google",
      refreshToken: Redacted.make(adRef),
      workspaceId: WORKSPACE_ID,
    });

    yield* app.domainControl.drain;
  });

const advanceHighWater = (app: WorkerApp, account: AccountKey, version: TokenVersion): void => {
  if (compareVersion(version, app.expectedHighWater[account]) > 0) {
    app.expectedHighWater[account] = version;
  }
};

const performDisconnect = (
  app: WorkerApp,
  account: AccountKey,
): Effect.Effect<Reply, never, AppEnv> =>
  app.lifecycleLocks[account].withPermits(1)(
    Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const vault = yield* TokenVault;

      app.provider[account].revokedGens.add(app.provider[account].currentGen);

      if (account === "ad_google") {
        yield* vault.deleteCredential(AD_GOOGLE_ID).pipe(Effect.ignore);
      } else {
        const socialId = account === "soc_x" ? SOC_X_ID : SOC_YT_ID;
        yield* peal
          .DisconnectSocialAccount(
            new DisconnectSocialAccount({
              socialAccountId: socialId,
              workspaceId: WORKSPACE_ID,
            }),
            { headers: app.ownerHeaders },
          )
          .pipe(Effect.ignore);
        yield* Effect.yieldNow;
        yield* vault.deleteCredential(socialId).pipe(Effect.ignore);
      }

      app.expectedDisconnected[account] = true;

      return { account, kind: "disconnected" };
    }),
  );

const performReconnect = (
  app: WorkerApp,
  account: AccountKey,
  revokeOld: boolean,
): Effect.Effect<Reply, never, AppEnv> =>
  app.lifecycleLocks[account].withPermits(1)(
    Effect.gen(function* () {
      const peal = yield* PealApi.Client;
      const vault = yield* TokenVault;
      const nowMs = yield* Clock.currentTimeMillis;

      const pState = app.provider[account];
      if (revokeOld) {
        pState.revokedGens.add(pState.currentGen);
      }
      pState.currentGen += 1;
      const newGen = pState.currentGen;
      pState.nextRotByGen.set(newGen, 0);
      pState.mode = "ok";

      const freshExpiresAtMs = nowMs + 8 * DAY_MS;
      const access = makeAccessToken(account, newGen, 0);
      const refresh = makeRefreshToken(account, newGen, 0);
      app.issuedSecrets.add(access);
      app.issuedSecrets.add(refresh);

      if (account === "ad_google") {
        yield* vault
          .storeAdCredential({
            accountRefId: AD_GOOGLE_ID,
            credentials: {
              accessToken: Redacted.make(access),
              externalAccountId: "1112223333",
              loginCustomerId: "9998887777",
            },
            expiresAtMs: freshExpiresAtMs,
            network: "google",
            refreshToken: Redacted.make(refresh),
            workspaceId: WORKSPACE_ID,
          })
          .pipe(Effect.ignore);
      } else {
        const socialId = account === "soc_x" ? SOC_X_ID : SOC_YT_ID;
        const platform = account === "soc_x" ? "x" : "youtube";
        const handle = account === "soc_x" ? "@tear_x" : "@tear_yt";
        const extId = account === "soc_x" ? "x_ext_tear" : "yt_ext_tear";
        const scopes =
          account === "soc_x"
            ? "tweet.read tweet.write offline.access"
            : "https://www.googleapis.com/auth/youtube.upload";

        yield* vault
          .storeSocialCredential({
            accountRefId: socialId,
            credentials: {
              accessToken: Redacted.make(access),
              externalAccountId: extId,
              handle,
            },
            expiresAtMs: freshExpiresAtMs,
            platform,
            refreshToken: Redacted.make(refresh),
            scopes,
            workspaceId: WORKSPACE_ID,
            xAnalyticsOptIn: account === "soc_x",
          })
          .pipe(Effect.ignore);

        yield* Effect.yieldNow;

        yield* peal
          .ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: account === "soc_x" ? "Tear X" : "Tear YouTube",
              externalAccountId: extId,
              handle,
              loginKind: null,
              platform,
              socialAccountId: socialId,
              tokenExpiresAt: DateTime.makeUnsafe(freshExpiresAtMs),
              vaultRef: `vault:${WORKSPACE_ID}:${socialId}`,
              workspaceId: WORKSPACE_ID,
            }),
            { headers: app.ownerHeaders },
          )
          .pipe(Effect.ignore);
      }

      app.expectedDisconnected[account] = false;
      advanceHighWater(app, account, { gen: newGen, rot: 0 });

      return { account, gen: newGen, kind: "reconnected", revokeOld };
    }),
  );

const performExternalRotate = (
  app: WorkerApp,
  account: AccountKey,
): Effect.Effect<Reply, never, AppEnv> =>
  app.lifecycleLocks[account].withPermits(1)(
    Effect.gen(function* () {
      const vault = yield* TokenVault;
      const peal = yield* PealApi.Client;
      const auth = yield* AuthService;
      const nowMs = yield* Clock.currentTimeMillis;

      const pState = app.provider[account];

      if (account === "ad_google") {
        const stored = yield* vault
          .getAdCredential(AD_GOOGLE_ID, { network: "google", workspaceId: WORKSPACE_ID })
          .pipe(Effect.orElseSucceed(() => null));
        if (stored === null) {
          return { account, applied: false, kind: "externalRotated", version: null };
        }

        const parsed = parseTokenVersion(Redacted.value(stored.credentials.accessToken));
        const gen = parsed?.version.gen ?? pState.currentGen;
        const nextRot = Math.max(pState.nextRotByGen.get(gen) ?? 0, parsed?.version.rot ?? 0) + 1;
        pState.nextRotByGen.set(gen, nextRot);
        const nextAccess = makeAccessToken("ad_google", gen, nextRot);
        app.issuedSecrets.add(nextAccess);
        const rotatedExpiresAtMs = nowMs + REFRESH_TTL_SEC.ad_google * 1000;

        yield* vault
          .storeAdCredential({
            ...stored,
            credentials: {
              ...stored.credentials,
              accessToken: Redacted.make(nextAccess),
            },
            expiresAtMs: rotatedExpiresAtMs,
          })
          .pipe(Effect.ignore);

        advanceHighWater(app, account, { gen, rot: nextRot });

        return {
          account,
          applied: true,
          kind: "externalRotated",
          version: { gen, rot: nextRot },
        };
      }

      const socialId = account === "soc_x" ? SOC_X_ID : SOC_YT_ID;
      const platform = account === "soc_x" ? "x" : "youtube";
      const stored = yield* vault
        .getSocialCredential(socialId, { platform, workspaceId: WORKSPACE_ID })
        .pipe(Effect.orElseSucceed(() => null));
      if (stored === null) {
        return { account, applied: false, kind: "externalRotated", version: null };
      }

      const parsed = parseTokenVersion(Redacted.value(stored.credentials.accessToken));
      const gen = parsed?.version.gen ?? pState.currentGen;
      const nextRot = Math.max(pState.nextRotByGen.get(gen) ?? 0, parsed?.version.rot ?? 0) + 1;
      pState.nextRotByGen.set(gen, nextRot);
      const nextAccess = makeAccessToken(account, gen, nextRot);
      const nextRefresh =
        account === "soc_x"
          ? Redacted.make(makeRefreshToken(account, gen, nextRot))
          : stored.refreshToken;
      app.issuedSecrets.add(nextAccess);
      if (nextRefresh !== null) {
        app.issuedSecrets.add(Redacted.value(nextRefresh));
      }
      const rotatedExpiresAtMs = nowMs + REFRESH_TTL_SEC[account] * 1000;

      yield* vault
        .storeSocialCredential({
          ...stored,
          credentials: {
            ...stored.credentials,
            accessToken: Redacted.make(nextAccess),
          },
          expiresAtMs: rotatedExpiresAtMs,
          refreshToken: nextRefresh,
        })
        .pipe(Effect.ignore);

      const sysHeaders = yield* auth.internalSystemHeaders("peer-replica");
      yield* peal
        .RefreshSocialAccountToken(
          new RefreshSocialAccountToken({
            socialAccountId: socialId,
            tokenExpiresAt: DateTime.makeUnsafe(rotatedExpiresAtMs),
            vaultRef: `vault:${WORKSPACE_ID}:${socialId}`,
            workspaceId: WORKSPACE_ID,
          }),
          { headers: sysHeaders },
        )
        .pipe(Effect.ignore);

      advanceHighWater(app, account, { gen, rot: nextRot });

      return {
        account,
        applied: true,
        kind: "externalRotated",
        version: { gen, rot: nextRot },
      };
    }),
  );

const readVaultAccountSnap = (
  account: AccountKey,
): Effect.Effect<VaultAccountSnap, never, TokenVault> =>
  Effect.gen(function* () {
    const vault = yield* TokenVault;

    if (account === "ad_google") {
      const stored = yield* vault
        .getAdCredential(AD_GOOGLE_ID, { network: "google", workspaceId: WORKSPACE_ID })
        .pipe(Effect.orElseSucceed(() => null));
      if (stored === null) {
        return { expiresAtMs: null, hasRefreshToken: false, present: false, version: null };
      }

      const parsed = parseTokenVersion(Redacted.value(stored.credentials.accessToken));

      return {
        expiresAtMs: stored.expiresAtMs,
        hasRefreshToken: stored.refreshToken !== null,
        present: true,
        version: parsed?.version ?? null,
      };
    }

    const socialId = account === "soc_x" ? SOC_X_ID : SOC_YT_ID;
    const platform = account === "soc_x" ? "x" : "youtube";
    const stored = yield* vault
      .getSocialCredential(socialId, { platform, workspaceId: WORKSPACE_ID })
      .pipe(Effect.orElseSucceed(() => null));
    if (stored === null) {
      return { expiresAtMs: null, hasRefreshToken: false, present: false, version: null };
    }

    const parsed = parseTokenVersion(Redacted.value(stored.credentials.accessToken));

    return {
      expiresAtMs: stored.expiresAtMs,
      hasRefreshToken: stored.refreshToken !== null,
      present: true,
      version: parsed?.version ?? null,
    };
  });

const workerHost = host<WorkerApp, Act, Reply, Snap>({
  act: async (app, action) =>
    Match.value(action).pipe(
      Match.when({ op: "sweep" }, ({ worker }) =>
        app.scheduler.run(
          Effect.provide(
            runTokenHealthOnce().pipe(
              Effect.map((summary): Reply => ({
                adAccountsAlerted: summary.adAccountsAlerted,
                expiredCount: summary.expiredCount,
                expiringSoonCount: summary.expiringSoonCount,
                kind: "sweep",
                refreshedCount: summary.refreshedCount,
                refreshFailedCount: summary.refreshFailedCount,
                scannedCount: summary.scannedCount,
                worker,
              })),
            ),
            app.context,
          ),
          { label: `sweep:${worker}` },
        ),
      ),
      Match.when({ op: "setMode" }, ({ account, mode }) =>
        app.scheduler.run(
          Effect.sync((): Reply => {
            app.provider[account].mode = mode;

            return { account, kind: "modeSet", mode };
          }),
          { label: `setMode:${account}:${mode}` },
        ),
      ),
      Match.when({ op: "disconnect" }, ({ account }) =>
        app.scheduler.run(Effect.provide(performDisconnect(app, account), app.context), {
          label: `disconnect:${account}`,
        }),
      ),
      Match.when({ op: "reconnect" }, ({ account, revokeOld }) =>
        app.scheduler.run(Effect.provide(performReconnect(app, account, revokeOld), app.context), {
          label: `reconnect:${account}`,
        }),
      ),
      Match.when({ op: "externalRotate" }, ({ account }) =>
        app.scheduler.run(Effect.provide(performExternalRotate(app, account), app.context), {
          label: `externalRotate:${account}`,
        }),
      ),
      Match.when({ op: "advanceTime" }, ({ deltaMs }) =>
        app.scheduler.run(
          Effect.provide(
            Effect.gen(function* () {
              app.scheduler.runtime.advanceClockByMs(deltaMs);
              const nowMs = yield* Clock.currentTimeMillis;

              return { deltaMs, kind: "timeAdvanced", nowMs } satisfies Reply;
            }),
            app.context,
          ),
          { label: `advanceTime:${String(deltaMs)}` },
        ),
      ),
      Match.exhaustive,
    ),
  close: async (app) => {
    try {
      await app.runtime.dispose();
    } finally {
      Object.defineProperty(globalThis, "crypto", {
        configurable: true,
        value: app.originalCrypto,
      });
    }
  },
  observe: async (app) =>
    Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          yield* app.domainControl.drain;
          const nowMs = yield* Clock.currentTimeMillis;
          const peal = yield* PealApi.Client;

          const [socXVault, socYtVault, adGoogleVault, conns] = yield* Effect.all(
            [
              readVaultAccountSnap("soc_x"),
              readVaultAccountSnap("soc_yt"),
              readVaultAccountSnap("ad_google"),
              peal.WorkspaceConnections.get(WORKSPACE_ID, { headers: app.ownerHeaders }).pipe(
                Effect.orElseSucceed(() => null),
              ),
            ],
            { concurrency: 4 },
          );

          const toDomainSnap = (id: SocialAccountId): DomainSocialSnap => {
            const entry = conns?.connections[id];
            if (entry === undefined) {
              return { status: "absent", tokenExpiresAtMs: null };
            }

            return {
              status: entry.status,
              tokenExpiresAtMs:
                entry.tokenExpiresAt !== null ? DateTime.toEpochMillis(entry.tokenExpiresAt) : null,
            };
          };

          const vaultMap: Readonly<Record<AccountKey, VaultAccountSnap>> = {
            ad_google: adGoogleVault,
            soc_x: socXVault,
            soc_yt: socYtVault,
          };

          for (const account of ACCOUNTS) {
            const vSnap = vaultMap[account];
            if (!app.expectedDisconnected[account] && vSnap.version !== null) {
              advanceHighWater(app, account, vSnap.version);
            }
          }

          return {
            doubleBurnEvents: [...app.doubleBurnEvents],
            emails: [...app.emailAudit],
            expectedDisconnected: { ...app.expectedDisconnected },
            expectedHighWater: {
              ad_google: { ...app.expectedHighWater.ad_google },
              soc_x: { ...app.expectedHighWater.soc_x },
              soc_yt: { ...app.expectedHighWater.soc_yt },
            },
            nowMs,
            prematureRefreshEvents: [...app.prematureRefreshEvents],
            providerModes: {
              ad_google: app.provider.ad_google.mode,
              soc_x: app.provider.soc_x.mode,
              soc_yt: app.provider.soc_yt.mode,
            },
            socialDomain: {
              soc_x: toDomainSnap(SOC_X_ID),
              soc_yt: toDomainSnap(SOC_YT_ID),
            },
            vault: vaultMap,
          } satisfies Snap;
        }),
        app.context,
      ),
    ),
  open: async (ctx) => {
    const scheduler = new EffectHostScheduler({
      autoAdvance: false,
      maxOpsBeforeYield: 64,
      runtime: {
        epochMillis: BASE_EPOCH_MS,
      },
      seed: ctx.seed,
    });

    const originalCrypto = globalThis.crypto;
    const trackedCrypto = seededWebCrypto(
      ctx.seed,
      originalCrypto.subtle,
      () => {},
      (work) => scheduler.trackLocalIo(work, "webcrypto"),
    );
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: trackedCrypto,
    });

    const provider = makeInitialProviderState();
    const doubleBurnEvents: string[] = [];
    const prematureRefreshEvents: string[] = [];
    const emailAudit: EmailAuditEntry[] = [];
    const issuedSecrets = new Set<string>();

    const configLayer = ServerConfigTest({
      googleAdsClientId: Option.some("gads_tear_cid"),
      googleAdsClientSecret: Option.some(Redacted.make("gads_tear_secret")),
      xClientId: Option.some("x_tear_cid"),
      xClientSecret: Option.some(Redacted.make("x_tear_secret")),
      youtubeClientId: Option.some("yt_tear_cid"),
      youtubeClientSecret: Option.some(Redacted.make("yt_tear_secret")),
    });

    const virtualClockLayer = Layer.succeed(Clock.Clock, scheduler.runtime.clock);
    const storeLayer = makeOperationalStoreLayer(ctx.bug === PLANTED_BUG).pipe(
      Layer.provide(virtualClockLayer),
    );
    const mailerLayer = makeAuditedMailerLayer(emailAudit, issuedSecrets).pipe(
      Layer.provide(Layer.mergeAll(virtualClockLayer, storeLayer)),
    );
    const baseInfra = Layer.mergeAll(
      Logger.layer([]),
      Layer.succeed(Tracer.Tracer, seededTracer(ctx.seed)),
      virtualClockLayer,
      configLayer,
      storeLayer,
      mailerLayer,
      PostHogServiceMemory,
      MediaStorageMemory,
      AuthServiceMemory,
    );
    const vaultLayer = TokenVaultLive.pipe(Layer.provide(baseInfra));
    const sessionLayer = SessionLive.pipe(Layer.provide(baseInfra));
    const reconnectAlertsLayer = ReconnectAlertsLive.pipe(Layer.provide(baseInfra));
    const erasureNotifierLayer = ErasureNotifierLive.pipe(Layer.provide(baseInfra));
    const publicHttpLayer = makeFakeOAuthPublicHttpLayer(
      provider,
      doubleBurnEvents,
      prematureRefreshEvents,
      issuedSecrets,
    ).pipe(Layer.provide(vaultLayer));

    const payments = makePaymentProviderMemory();
    const dispatcher = makePublishDispatcherMemory();
    const executor = makeAdExecutorMemory();
    const pealRuntime = makePealRuntimeInMemory({ manual: true });

    const deps = Layer.mergeAll(
      baseInfra,
      vaultLayer,
      sessionLayer,
      reconnectAlertsLayer,
      erasureNotifierLayer,
      publicHttpLayer,
      payments.layer,
      dispatcher.layer,
      executor.layer,
    );
    const fullLayer = Layer.mergeAll(deps, pealRuntime.layer.pipe(Layer.provide(deps)));
    const runtime = ManagedRuntime.make(fullLayer);
    const context = await runtime.context();

    const ownerHeaders = Headers.fromInput({
      authorization: `Bearer ${OWNER_SESSION_TOKEN}`,
    });

    const app: WorkerApp = {
      context,
      domainControl: pealRuntime.control,
      doubleBurnEvents,
      emailAudit,
      expectedDisconnected: {
        ad_google: false,
        soc_x: false,
        soc_yt: false,
      },
      expectedHighWater: {
        ad_google: { gen: 1, rot: 0 },
        soc_x: { gen: 1, rot: 0 },
        soc_yt: { gen: 1, rot: 0 },
      },
      issuedSecrets,
      lifecycleLocks: {
        ad_google: Semaphore.makeUnsafe(1),
        soc_x: Semaphore.makeUnsafe(1),
        soc_yt: Semaphore.makeUnsafe(1),
      },
      originalCrypto,
      ownerHeaders,
      prematureRefreshEvents,
      provider,
      runtime,
      scheduler,
    };

    await Effect.runPromise(Effect.provide(seedInitialState(app), context));

    return app;
  },
  scheduler: (app) => app.scheduler,
  settle: async (app) => {
    await Effect.runPromise(Effect.provide(app.domainControl.drain, app.context));
  },
});

export default test<Act, State, { readonly worker: typeof workerHost }>({
  act(w, action) {
    if (action.op === "sweep") {
      w.state.sweepCount += 1;
    }

    w.hosts.worker.send(action);
  },
  bug: PLANTED_BUG,
  check(w) {
    const snap = w.snapshots.worker;

    // 1. Single-use refresh tokens (X) must never be double-burned or refreshed outside lead window.
    expect(snap.doubleBurnEvents, "no-single-use-refresh-double-burn").toEqual([]);
    expect(snap.prematureRefreshEvents, "no-refresh-outside-lead-window").toEqual([]);

    // 2. Per-account vault, monotonicity, disconnect, and domain health-status invariants.
    for (const account of ACCOUNTS) {
      const vaultSnap = snap.vault[account];
      const isDisconnected = snap.expectedDisconnected[account];
      const highWater = snap.expectedHighWater[account];

      if (isDisconnected) {
        assert(
          !vaultSnap.present,
          `disconnected-credential-not-resurrected-${account}`,
          `Disconnected account ${account} still has a credential in TokenVault (version=${JSON.stringify(vaultSnap.version)})`,
        );
      } else {
        assert(
          vaultSnap.present,
          `connected-account-vault-preserved-${account}`,
          `Connected account ${account} unexpectedly lost its TokenVault credential`,
        );
        assert(
          vaultSnap.hasRefreshToken,
          `connected-account-refresh-token-preserved-${account}`,
          `Connected account ${account} lost its refresh token`,
        );
        assert(
          vaultSnap.version !== null,
          `vault-token-version-well-formed-${account}`,
          `Connected account ${account} has a corrupted/unparseable access token`,
        );

        if (vaultSnap.version !== null) {
          assert(
            compareVersion(vaultSnap.version, highWater) >= 0,
            `no-stale-token-overwrite-${account}`,
            `Account ${account} regressed from version g${String(highWater.gen)}_r${String(highWater.rot)} to g${String(vaultSnap.version.gen)}_r${String(vaultSnap.version.rot)}`,
          );
        }
      }
    }

    for (const social of SOCIAL_ACCOUNTS) {
      const domainSnap = snap.socialDomain[social];
      const vaultSnap = snap.vault[social];
      const isDisconnected = snap.expectedDisconnected[social];

      if (isDisconnected) {
        assert(
          domainSnap.status === "absent" || domainSnap.status === "disconnected",
          `disconnected-domain-status-${social}`,
          `Disconnected social account ${social} unexpectedly remained in WorkspaceConnections with status "${domainSnap.status}"`,
        );
      } else {
        assert(
          domainSnap.status !== "disconnected" && domainSnap.status !== "absent",
          `connected-domain-not-disconnected-${social}`,
          `Connected social account ${social} unexpectedly has status ${domainSnap.status}`,
        );

        const vaultHealthy =
          vaultSnap.present &&
          (vaultSnap.expiresAtMs === null ||
            vaultSnap.expiresAtMs > snap.nowMs + LEAD_WINDOW_MS[social]);

        if (vaultHealthy) {
          assert(
            domainSnap.status === "active",
            `healthy-token-domain-status-active-${social}`,
            `Social account ${social} has a healthy vault token (expiresAtMs=${String(vaultSnap.expiresAtMs)}, nowMs=${String(snap.nowMs)}) but domain status is "${domainSnap.status}"`,
          );
          if (vaultSnap.expiresAtMs !== null && domainSnap.tokenExpiresAtMs !== null) {
            assert(
              domainSnap.tokenExpiresAtMs >= vaultSnap.expiresAtMs,
              `no-stale-domain-expiry-regression-${social}`,
              `Social account ${social} domain expiry (${String(domainSnap.tokenExpiresAtMs)}) regressed behind healthy vault expiry (${String(vaultSnap.expiresAtMs)})`,
            );
          }
        }
      }
    }

    // 3. Email safety, cooldown deduplication, and stale-alert suppression invariants.
    const lastAlertByBucket = new Map<string, number>();

    for (const email of snap.emails) {
      assert(
        !email.leakedSecret,
        "no-secrets-leaked-in-emails",
        `Reconnect email (${String(email.idempotencyKey)}) leaked an OAuth access or refresh token`,
      );

      if (email.source === "worker") {
        assert(
          !email.disconnectedAtSend,
          "disconnected-account-never-emailed",
          `Worker sent a reconnect email (${String(email.idempotencyKey)}) for already-disconnected account ${String(email.account)}`,
        );
        assert(
          !email.vaultHealthyAtSend,
          "healthy-account-never-emailed",
          `Worker sent a reconnect email (${String(email.idempotencyKey)}) for account ${String(email.account)} whose vault token was already healthy`,
        );

        if (email.alertBucketKey !== null) {
          const prevSentAt = lastAlertByBucket.get(email.alertBucketKey);
          if (prevSentAt !== undefined) {
            assert(
              email.sentAtMs - prevSentAt >= ALERT_COOLDOWN_MS,
              "alert-cooldown-no-duplicate-email",
              `Duplicate alert for ${email.alertBucketKey} sent ${String(email.sentAtMs - prevSentAt)}ms after previous alert (< 72h cooldown)`,
            );
          }
          lastAlertByBucket.set(email.alertBucketKey, email.sentAtMs);
        }
      }
    }
  },
  choices(w): Choice<Act>[] {
    const snap = w.snapshots.worker;
    const list: Choice<Act>[] = [
      choice<Act>({ op: "sweep", worker: "w1" }, 4),
      choice<Act>({ op: "sweep", worker: "w2" }, 4),
      choice<Act>({ deltaMs: 35 * MINUTE_MS, op: "advanceTime" }, 2),
      choice<Act>({ deltaMs: 90 * MINUTE_MS, op: "advanceTime" }, 2),
      choice<Act>({ deltaMs: 73 * HOUR_MS, op: "advanceTime" }, 1),
      choice<Act>({ deltaMs: 7 * DAY_MS + 23 * HOUR_MS + 40 * MINUTE_MS, op: "advanceTime" }, 1),
    ];

    for (const account of ACCOUNTS) {
      const isDisconnected = snap.expectedDisconnected[account];
      const currentMode = snap.providerModes[account];

      if (!isDisconnected) {
        list.push(choice<Act>({ account, op: "disconnect" }, 2));
        list.push(choice<Act>({ account, op: "externalRotate" }, 2));
        list.push(choice<Act>({ account, op: "reconnect", revokeOld: true }, 2));
        list.push(choice<Act>({ account, op: "reconnect", revokeOld: false }, 2));

        const modes: readonly ProviderMode[] = [
          "ok",
          "transient_429",
          "transient_once_503",
          "permanent_401",
        ];
        for (const mode of modes) {
          if (mode !== currentMode) {
            list.push(choice<Act>({ account, mode, op: "setMode" }, 1));
          }
        }
      } else {
        list.push(choice<Act>({ account, op: "reconnect", revokeOld: true }, 3));
      }
    }

    return list;
  },
  concurrency: 3,
  hosts: { worker: workerHost },
  id: "token-health-worker-concurrency",
  maxSteps: 16,
  reply(_w, _sent, rawReply) {
    const decoded = Schema.decodeUnknownOption(ReplySchema)(rawReply);
    if (Option.isNone(decoded)) {
      return;
    }

    const reply = decoded.value;

    if (reply.kind === "sweep") {
      assert(
        reply.refreshedCount >= 0 &&
          reply.refreshFailedCount >= 0 &&
          reply.expiredCount >= 0 &&
          reply.expiringSoonCount >= 0 &&
          reply.adAccountsAlerted >= 0 &&
          reply.scannedCount >= 0,
        "summary-counts-non-negative",
        `Negative summary counts returned by ${reply.worker}: ${JSON.stringify(reply)}`,
      );
      assert(
        reply.refreshedCount + reply.refreshFailedCount <= reply.scannedCount,
        "summary-refresh-counts-bounded-by-scanned",
        `Refresh outcomes (${String(reply.refreshedCount)}+${String(reply.refreshFailedCount)}) exceeded scannedCount (${String(reply.scannedCount)})`,
      );
      assert(
        reply.expiredCount + reply.expiringSoonCount <= reply.scannedCount,
        "summary-expiry-counts-bounded-by-scanned",
        `Expiry counts (${String(reply.expiredCount)}+${String(reply.expiringSoonCount)}) exceeded scannedCount (${String(reply.scannedCount)})`,
      );
      assert(
        reply.adAccountsAlerted <= reply.scannedCount,
        "summary-ad-alerts-bounded-by-scanned",
        `Ad alert count (${String(reply.adAccountsAlerted)}) exceeded scannedCount (${String(reply.scannedCount)})`,
      );
    }
  },
  state: () => ({
    sweepCount: 0,
  }),
});
