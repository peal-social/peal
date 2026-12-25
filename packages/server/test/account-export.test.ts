import { describe, expect, it } from "@effect/vitest";
import { CreateWorkspace, PealApi } from "@peal/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuth, PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory, sha256Hex } from "../src/db/OperationalStore.ts";
import { normalizeHttpRoute, PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";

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

const ExportErrorSchema = Schema.Struct({
  code: Schema.optional(Schema.String),
  error: Schema.String,
});

const decodeResponseJson = <S extends Schema.Decoder<unknown, never>>(
  response: Response,
  schema: S,
): Effect.Effect<S["Type"]> =>
  Effect.promise(() => response.json()).pipe(Effect.map(Schema.decodeUnknownSync(schema)));

const AccountExportPayloadSchema = Schema.Struct({
  apiKeys: Schema.Array(
    Schema.Struct({
      createdAt: Schema.String,
      id: Schema.String,
      keyPrefix: Schema.String,
      lastUsedAt: Schema.NullOr(Schema.String),
      name: Schema.String,
      revoked: Schema.Boolean,
      scopes: Schema.Array(Schema.String),
      workspaceId: Schema.String,
    }),
  ),
  billingWithdrawals: Schema.Array(
    Schema.Struct({
      action: Schema.String,
      planTier: Schema.NullOr(Schema.String),
      referenceId: Schema.NullOr(Schema.String),
      timestamp: Schema.String,
      workspaceId: Schema.String,
    }),
  ),
  exportedAtIso: Schema.String,
  linkedSignInProviders: Schema.Array(
    Schema.Struct({
      accountId: Schema.String,
      createdAt: Schema.NullOr(Schema.String),
      providerId: Schema.String,
    }),
  ),
  oauthConsents: Schema.Array(
    Schema.Struct({
      clientId: Schema.String,
      clientName: Schema.String,
      createdAt: Schema.NullOr(Schema.String),
      scopes: Schema.Array(Schema.String),
      workspaceId: Schema.String,
    }),
  ),
  profile: Schema.Struct({
    createdAt: Schema.NullOr(Schema.String),
    email: Schema.String,
    emailVerified: Schema.Boolean,
    id: Schema.String,
    image: Schema.NullOr(Schema.String),
    name: Schema.String,
    updatedAt: Schema.NullOr(Schema.String),
  }),
  schemaVersion: Schema.Literal(1),
  sessions: Schema.Array(
    Schema.Struct({
      createdAt: Schema.NullOr(Schema.String),
      expiresAt: Schema.NullOr(Schema.String),
      id: Schema.String,
      ipAddress: Schema.NullOr(Schema.String),
      userAgent: Schema.NullOr(Schema.String),
    }),
  ),
  workspaceMemberships: Schema.Array(
    Schema.Struct({
      createdAt: Schema.NullOr(Schema.String),
      role: Schema.String,
      workspaceId: Schema.String,
      workspaceName: Schema.NullOr(Schema.String),
    }),
  ),
});

class CookieJar {
  private readonly cookies = new Map<string, string>();

  applyResponse(response: Response): void {
    for (const header of response.headers.getSetCookie()) {
      const first = header.split(";")[0]?.trim() ?? "";
      const eqIdx = first.indexOf("=");
      if (eqIdx <= 0) {
        continue;
      }
      const name = first.slice(0, eqIdx).trim();
      const value = first.slice(eqIdx + 1).trim();
      if (value.length === 0) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  toHeader(): string {
    return Array.from(this.cookies.entries(), ([name, value]) => `${name}=${value}`).join("; ");
  }
}

const buildExportTestAppLayer = (apiUrl: string, appUrl: string) => {
  const cfg = ServerConfigTest({
    apiUrl,
    appUrl,
    billingEnabled: false,
  });
  const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
  const runtimeHarness = makePealRuntimeInMemory();
  const payments = makePaymentProviderMemory();
  const adExec = makeAdExecutorMemory();

  const baseInfra = Layer.mergeAll(
    cfg,
    fakeHttp,
    OperationalStoreMemory,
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

  return Layer.mergeAll(fullInfra, externals, runtimeHarness.layer.pipe(Layer.provide(externals)));
};

describe("GDPR Art. 15/20 personal data export (GET /api/account/export)", () => {
  it("normalizes /api/account/export as an exact HTTP metric route", () => {
    expect(normalizeHttpRoute("/api/account/export")).toBe("/api/account/export");
  });

  it.live(
    "enforces human-session authentication, exports only the signed-in user's personal data, and strips all secrets and other users' PII",
    () =>
      Effect.gen(function* () {
        const apiUrl = "https://api.peal-export.example";
        const appUrl = "https://app.peal-export.example";
        const appLayer = buildExportTestAppLayer(apiUrl, appUrl);
        const sharedContext = yield* Layer.build(appLayer);
        const sharedLayer = Layer.succeedContext(sharedContext);
        const store = Context.get(sharedContext, OperationalStore);
        const authService = Context.get(sharedContext, AuthService);
        const betterAuth = Context.get(sharedContext, PealBetterAuth);
        const peal = Context.get(sharedContext, PealApi.Client);
        const httpLayer = PealFullServerRoutes.pipe(Layer.provide(sharedLayer));
        const { dispose, handler } = HttpRouter.toWebHandler(httpLayer, { disableLogger: true });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        // 1. Unauthenticated caller receives 401
        const unauthRes = yield* Effect.promise(() =>
          handler(new Request(`${apiUrl}/api/account/export`, { method: "GET" })),
        );
        expect(unauthRes.status).toBe(401);

        // 2. Sign up Alice and Bob via real Better Auth endpoints
        const aliceJar = new CookieJar();
        const alicePassword = "AliceExportPassword!2026";
        const aliceSignUpRes = yield* Effect.promise(() =>
          handler(
            new Request(`${apiUrl}/api/auth/sign-up/email`, {
              body: JSON.stringify({
                email: "alice.export@northstar.example",
                name: "Alice Export",
                password: alicePassword,
              }),
              headers: {
                "content-type": "application/json",
                origin: appUrl,
                "user-agent": "PealExportTestBrowser/1.0",
              },
              method: "POST",
            }),
          ),
        );
        expect(aliceSignUpRes.status).toBe(200);
        aliceJar.applyResponse(aliceSignUpRes);
        const aliceSignUp = yield* decodeResponseJson(aliceSignUpRes, SignUpResponseSchema);
        const aliceId = aliceSignUp.user.id;
        const aliceSessionToken = aliceSignUp.token ?? "";
        expect(aliceSessionToken.length).toBeGreaterThan(0);

        const bobJar = new CookieJar();
        const bobPassword = "BobPrivatePassword!2026";
        const bobSignUpRes = yield* Effect.promise(() =>
          handler(
            new Request(`${apiUrl}/api/auth/sign-up/email`, {
              body: JSON.stringify({
                email: "bob.private@northstar.example",
                name: "Bob Private",
                password: bobPassword,
              }),
              headers: {
                "content-type": "application/json",
                origin: appUrl,
              },
              method: "POST",
            }),
          ),
        );
        expect(bobSignUpRes.status).toBe(200);
        bobJar.applyResponse(bobSignUpRes);
        const bobSignUp = yield* decodeResponseJson(bobSignUpRes, SignUpResponseSchema);
        const bobId = bobSignUp.user.id;

        // 3. Enable 2FA for Alice (creates TOTP secret + backup codes that must NEVER leak)
        const enable2faRes = yield* Effect.promise(() =>
          handler(
            new Request(`${apiUrl}/api/auth/two-factor/enable`, {
              body: JSON.stringify({ password: alicePassword }),
              headers: {
                "content-type": "application/json",
                cookie: aliceJar.toHeader(),
                origin: appUrl,
              },
              method: "POST",
            }),
          ),
        );
        expect(enable2faRes.status).toBe(200);
        const twoFactor = yield* decodeResponseJson(enable2faRes, EnableTwoFactorResponseSchema);
        const totpSecret = new URL(twoFactor.totpURI).searchParams.get("secret") ?? "";
        expect(totpSecret.length).toBeGreaterThan(0);
        expect(twoFactor.backupCodes.length).toBeGreaterThan(0);

        const workspaceId = WorkspaceId.make("ws_northstar_export");
        const secondWorkspaceId = WorkspaceId.make("ws_other_team_export");

        // 4. Create workspace in domain so display name resolves, plus memberships for Alice and Bob
        //    (must precede OAuth consents because CreateWorkspace DomainSync clears pre-existing grants)
        const systemHeaders = yield* authService.internalSystemHeaders("export-test-seed");
        yield* peal.CreateWorkspace(
          new CreateWorkspace({
            name: "Northstar Export Studio",
            ownerId: UserId.make(aliceId),
            slug: "northstar-export",
            timeZone: TimeZone.make("Europe/Paris"),
            workspaceId,
          }),
          { headers: systemHeaders },
        );

        yield* store.upsertMembership({
          createdAtIso: "2026-05-10T08:00:00.000Z",
          email: "alice.export@northstar.example",
          mfaEnabled: true,
          name: "Alice Export",
          role: "owner",
          userId: aliceId,
          workspaceId,
        });
        yield* store.upsertMembership({
          createdAtIso: "2026-05-15T09:30:00.000Z",
          email: "alice.export@northstar.example",
          mfaEnabled: true,
          name: "Alice Export",
          role: "editor",
          userId: aliceId,
          workspaceId: secondWorkspaceId,
        });
        yield* store.upsertMembership({
          createdAtIso: "2026-05-12T10:00:00.000Z",
          email: "bob.private@northstar.example",
          mfaEnabled: false,
          name: "Bob Private",
          role: "editor",
          userId: bobId,
          workspaceId,
        });

        // 5. Populate linked OAuth sign-in provider (with secret tokens), expired session,
        //    and OAuth consents for both Alice and Bob directly in Better Auth adapter
        const aliceOAuthAccessToken = "ya29_synthetic_alice_google_access_secret_token";
        const aliceOAuthRefreshToken = "1//synthetic_alice_google_refresh_secret_token";
        const aliceOAuthIdToken = "eyJ.synthetic_alice_google_id_token.sig";
        const expiredSessionToken = "tok_alice_expired_secret_token";
        const aliceClientId = "oauth_client_alice_agent";
        const bobClientId = "oauth_client_bob_agent";

        const { credentialPasswordHash, expiredSessionId } = yield* Effect.promise(async () => {
          const ctx = await betterAuth.auth.$context;
          const credAccount = await ctx.adapter.findOne<{ readonly password?: string }>({
            model: "account",
            where: [
              { field: "userId", value: aliceId },
              { field: "providerId", value: "credential" },
            ],
          });

          await ctx.adapter.create({
            data: {
              accessToken: aliceOAuthAccessToken,
              accountId: "google-sub-alice-001",
              createdAt: new Date("2026-06-01T10:00:00.000Z"),
              idToken: aliceOAuthIdToken,
              providerId: "google",
              refreshToken: aliceOAuthRefreshToken,
              updatedAt: new Date("2026-06-01T10:00:00.000Z"),
              userId: aliceId,
            },
            model: "account",
          });

          const expiredSessionInput = {
            createdAt: new Date("2020-01-01T00:00:00.000Z"),
            expiresAt: new Date("2020-01-02T00:00:00.000Z"),
            ipAddress: "198.51.100.99",
            token: expiredSessionToken,
            updatedAt: new Date("2020-01-01T00:00:00.000Z"),
            userAgent: "ExpiredBrowser/1.0",
            userId: aliceId,
          };
          const createdExpired = await ctx.adapter.create<
            typeof expiredSessionInput,
            { readonly id: string }
          >({
            data: expiredSessionInput,
            model: "session",
          });

          const minimalActiveSessionInput = {
            createdAt: new Date("2026-07-01T00:00:00.000Z"),
            expiresAt: new Date("2099-01-01T00:00:00.000Z"),
            token: "tok_alice_minimal_active_secret_token",
            updatedAt: new Date("2026-07-01T00:00:00.000Z"),
            userId: aliceId,
          };
          await ctx.adapter.create({
            data: minimalActiveSessionInput,
            model: "session",
          });

          await ctx.adapter.create({
            data: {
              clientId: aliceClientId,
              name: "Alice MCP Assistant",
              redirectUris: ["https://assistant.example/callback"],
            },
            model: "oauthClient",
          });
          await ctx.adapter.create({
            data: {
              clientId: aliceClientId,
              createdAt: new Date("2026-07-01T12:00:00.000Z"),
              referenceId: workspaceId,
              scopes: ["workspace:read", "ads:propose"],
              userId: aliceId,
            },
            model: "oauthConsent",
          });

          await ctx.adapter.create({
            data: {
              clientId: bobClientId,
              name: "Bob Private Agent",
              redirectUris: ["https://bob-agent.example/callback"],
            },
            model: "oauthClient",
          });
          await ctx.adapter.create({
            data: {
              clientId: bobClientId,
              createdAt: new Date("2026-07-02T12:00:00.000Z"),
              referenceId: workspaceId,
              scopes: ["workspace:read"],
              userId: bobId,
            },
            model: "oauthConsent",
          });

          return {
            credentialPasswordHash: credAccount?.password ?? "",
            expiredSessionId: createdExpired.id,
          };
        });
        expect(credentialPasswordHash.length).toBeGreaterThan(0);

        // 6. Seed active + revoked API keys for Alice and an API key for Bob
        const aliceRawKey = "peal_sk_synthetic_alice_export_secret_0001";
        const aliceKeyHash = yield* sha256Hex(aliceRawKey);
        const aliceRevokedKeyHash = yield* sha256Hex("peal_sk_synthetic_alice_revoked_0002");
        const bobKeyHash = yield* sha256Hex("peal_sk_synthetic_bob_private_0003");

        yield* store.saveApiKey({
          createdAtIso: "2026-06-10T11:00:00.000Z",
          id: "key_alice_active",
          lastUsedAtIso: "2026-06-12T14:00:00.000Z",
          name: "Alice CI Key",
          prefix: "peal_sk_synthe••••",
          revoked: false,
          role: "owner",
          scopes: ["workspace:read", "workspace:write"],
          secretHash: aliceKeyHash,
          userId: aliceId,
          workspaceId,
        });
        yield* store.saveApiKey({
          createdAtIso: "2026-06-05T11:00:00.000Z",
          id: "key_alice_revoked",
          lastUsedAtIso: null,
          name: "Alice Old Key",
          prefix: "peal_sk_oldkey••••",
          revoked: true,
          role: "owner",
          scopes: ["workspace:read"],
          secretHash: aliceRevokedKeyHash,
          userId: aliceId,
          workspaceId,
        });
        yield* store.saveApiKey({
          createdAtIso: "2026-06-11T11:00:00.000Z",
          id: "key_bob_private",
          lastUsedAtIso: null,
          name: "Bob Private Key",
          prefix: "peal_sk_bobkey••••",
          revoked: false,
          role: "editor",
          scopes: ["workspace:read"],
          secretHash: bobKeyHash,
          userId: bobId,
          workspaceId,
        });

        // 7. Seed billing withdrawal audit records (Alice's + Bob's + unrelated workspace audit event)
        yield* store.recordAuditEvent({
          action: "billing.contract_withdrawal_requested",
          actorId: aliceId,
          actorKind: "human",
          actorLabel: aliceId,
          category: "workspace",
          createdAtIso: "2026-07-05T15:00:00.000Z",
          id: "aud_alice_withdraw_1",
          ipAddress: "workspace-session",
          metadataJson: JSON.stringify({
            consumerEmail: "alice.export@northstar.example",
            consumerName: "Alice Export",
            planTier: "pro",
            referenceId: "wdr_alice_ref_001",
            requestedAtIso: "2026-07-05T15:00:00.000Z",
            subscriptionId: "sub_synthetic_alice",
          }),
          targetId: workspaceId,
          workspaceId,
        });
        yield* store.recordAuditEvent({
          action: "billing.contract_withdrawal_requested",
          actorId: bobId,
          actorKind: "human",
          actorLabel: bobId,
          category: "workspace",
          createdAtIso: "2026-07-06T15:00:00.000Z",
          id: "aud_bob_withdraw_1",
          ipAddress: "workspace-session",
          metadataJson: JSON.stringify({
            planTier: "scale",
            referenceId: "wdr_bob_private_ref_999",
          }),
          targetId: workspaceId,
          workspaceId,
        });
        yield* store.recordAuditEvent({
          action: "api_key.created",
          actorId: aliceId,
          actorKind: "human",
          actorLabel: aliceId,
          category: "keys",
          createdAtIso: "2026-06-10T11:00:00.000Z",
          id: "aud_unrelated_key_create",
          ipAddress: "workspace-session",
          metadataJson: JSON.stringify({ name: "Alice CI Key" }),
          targetId: "key_alice_active",
          workspaceId,
        });

        // 8. API key bearer caller MUST be rejected with 403 HumanSessionRequired
        const apiKeyRes = yield* Effect.promise(() =>
          handler(
            new Request(`${apiUrl}/api/account/export`, {
              headers: { authorization: `Bearer ${aliceRawKey}` },
              method: "GET",
            }),
          ),
        );
        expect(apiKeyRes.status).toBe(403);
        const apiKeyErr = yield* decodeResponseJson(apiKeyRes, ExportErrorSchema);
        expect(apiKeyErr.code).toBe("HumanSessionRequired");

        // 9. OAuth / MCP bearer caller MUST be rejected with 403 HumanSessionRequired
        const mcpBearerToken = "peal_mcp_synthetic_bearer_001";
        yield* authService.registerMcpToken({
          clientId: aliceClientId,
          revoked: false,
          role: "owner",
          scopes: ["workspace:read"],
          token: mcpBearerToken,
          userId: UserId.make(aliceId),
          workspaceId,
        });
        const mcpRes = yield* Effect.promise(() =>
          handler(
            new Request(`${apiUrl}/api/account/export`, {
              headers: { authorization: `Bearer ${mcpBearerToken}` },
              method: "GET",
            }),
          ),
        );
        expect(mcpRes.status).toBe(403);
        const mcpErr = yield* decodeResponseJson(mcpRes, ExportErrorSchema);
        expect(mcpErr.code).toBe("HumanSessionRequired");

        // 10. Visitor capability token caller MUST be rejected with 403 HumanSessionRequired
        const visitorToken = "rev_synthetic_visitor_001";
        yield* authService.registerVisitorToken({
          digest: "digest_synthetic_visitor_001",
          rawToken: visitorToken,
        });
        const visitorRes = yield* Effect.promise(() =>
          handler(
            new Request(`${apiUrl}/api/account/export`, {
              headers: { "x-peal-review-token": visitorToken },
              method: "GET",
            }),
          ),
        );
        expect(visitorRes.status).toBe(403);
        const visitorErr = yield* decodeResponseJson(visitorRes, ExportErrorSchema);
        expect(visitorErr.code).toBe("HumanSessionRequired");

        // 11. Authenticated human session receives 200 JSON attachment with no-store
        const exportRes = yield* Effect.promise(() =>
          handler(
            new Request(`${apiUrl}/api/account/export`, {
              headers: {
                cookie: aliceJar.toHeader(),
                origin: appUrl,
              },
              method: "GET",
            }),
          ),
        );
        const rawJsonText = yield* Effect.promise(() => exportRes.text());
        expect({
          body: exportRes.status === 200 ? "ok" : rawJsonText,
          status: exportRes.status,
        }).toStrictEqual({
          body: "ok",
          status: 200,
        });
        expect(exportRes.headers.get("content-type")).toContain("application/json");
        expect(exportRes.headers.get("content-disposition")).toBe(
          'attachment; filename="peal-account-export.json"',
        );
        expect(exportRes.headers.get("cache-control")).toBe("no-store");
        expect(exportRes.headers.get("x-content-type-options")).toBe("nosniff");

        const exported = Schema.decodeUnknownSync(AccountExportPayloadSchema)(
          JSON.parse(rawJsonText),
        );

        expect(exported.schemaVersion).toBe(1);
        expect(Date.parse(exported.exportedAtIso)).toBeGreaterThan(0);

        // Profile
        expect(exported.profile.id).toBe(aliceId);
        expect(exported.profile.email).toBe("alice.export@northstar.example");
        expect(exported.profile.emailVerified).toBe(false);
        expect(exported.profile.image).toBeNull();
        expect(exported.profile.name).toBe("Alice Export");
        expect(exported.profile.createdAt).not.toBeNull();
        expect(exported.profile.updatedAt).not.toBeNull();

        // Active sessions only (expired excluded; nullable ipAddress/userAgent normalized to null)
        expect(exported.sessions.length).toBe(2);
        expect(exported.sessions.every((session) => session.id !== expiredSessionId)).toBe(true);
        const browserSession = exported.sessions.find(
          (session) => session.userAgent === "PealExportTestBrowser/1.0",
        );
        const minimalSession = exported.sessions.find((session) => session.userAgent === null);
        expect(browserSession).toBeDefined();
        expect(browserSession?.ipAddress).toBe("127.0.0.1");
        expect(minimalSession).toBeDefined();
        expect(minimalSession?.ipAddress).toBeNull();
        expect(minimalSession?.userAgent).toBeNull();

        // Linked sign-in providers
        const providerIds = exported.linkedSignInProviders.map((p) => p.providerId).toSorted();
        expect(providerIds).toStrictEqual(["credential", "google"]);

        // Workspace memberships (with workspace display name resolved for active domain workspace)
        expect(exported.workspaceMemberships).toStrictEqual([
          {
            createdAt: "2026-05-10T08:00:00.000Z",
            role: "owner",
            workspaceId,
            workspaceName: "Northstar Export Studio",
          },
          {
            createdAt: "2026-05-15T09:30:00.000Z",
            role: "editor",
            workspaceId: secondWorkspaceId,
            workspaceName: null,
          },
        ]);

        // API keys (Alice's active + revoked metadata only; active key's lastUsedAt was touched by step 8)
        expect(exported.apiKeys.length).toBe(2);
        expect(exported.apiKeys[0]).toMatchObject({
          createdAt: "2026-06-10T11:00:00.000Z",
          id: "key_alice_active",
          keyPrefix: "peal_sk_synthe••••",
          name: "Alice CI Key",
          revoked: false,
          scopes: ["workspace:read", "workspace:write"],
          workspaceId,
        });
        expect(exported.apiKeys[0]?.lastUsedAt).not.toBeNull();
        expect(exported.apiKeys[1]).toStrictEqual({
          createdAt: "2026-06-05T11:00:00.000Z",
          id: "key_alice_revoked",
          keyPrefix: "peal_sk_oldkey••••",
          lastUsedAt: null,
          name: "Alice Old Key",
          revoked: true,
          scopes: ["workspace:read"],
          workspaceId,
        });

        // OAuth consents (Alice's only)
        expect(exported.oauthConsents).toStrictEqual([
          {
            clientId: aliceClientId,
            clientName: "Alice MCP Assistant",
            createdAt: "2026-07-01T12:00:00.000Z",
            scopes: ["workspace:read", "ads:propose"],
            workspaceId,
          },
        ]);

        // Billing withdrawals (Alice's only, no unrelated audit events)
        expect(exported.billingWithdrawals).toStrictEqual([
          {
            action: "billing.contract_withdrawal_requested",
            planTier: "pro",
            referenceId: "wdr_alice_ref_001",
            timestamp: "2026-07-05T15:00:00.000Z",
            workspaceId,
          },
        ]);

        // STRICT ZERO-SECRET & ZERO-OTHER-USER-PII ASSERTIONS on raw serialized payload
        const forbiddenValues = [
          // Passwords & hashes
          alicePassword,
          bobPassword,
          credentialPasswordHash,
          // Session tokens
          aliceSessionToken,
          "tok_alice_minimal_active_secret_token",
          expiredSessionToken,
          expiredSessionId,
          // 2FA secrets & backup codes
          totpSecret,
          ...twoFactor.backupCodes,
          // Linked OAuth provider tokens
          aliceOAuthAccessToken,
          aliceOAuthRefreshToken,
          aliceOAuthIdToken,
          // API key secrets & hashes
          aliceRawKey,
          aliceKeyHash,
          aliceRevokedKeyHash,
          bobKeyHash,
          // Other user's PII & records (Bob)
          bobId,
          "bob.private@northstar.example",
          "Bob Private",
          "key_bob_private",
          "peal_sk_bobkey",
          bobClientId,
          "Bob Private Agent",
          "wdr_bob_private_ref_999",
          // Unrelated audit event
          "aud_unrelated_key_create",
        ];

        for (const forbidden of forbiddenValues) {
          expect(rawJsonText).not.toContain(forbidden);
        }

        // Also assert forbidden field names never appear anywhere in the JSON document
        const forbiddenKeys = [
          '"password"',
          '"secretHash"',
          '"keyHash"',
          '"accessToken"',
          '"refreshToken"',
          '"idToken"',
          '"backupCodes"',
          '"totpURI"',
          '"token"',
        ];
        for (const forbiddenKey of forbiddenKeys) {
          expect(rawJsonText).not.toContain(forbiddenKey);
        }

        // Keep unused import lint happy while also verifying ApiKeyId-registered memory key is rejected
        yield* authService.registerApiKey({
          apiKeyId: ApiKeyId.make("key_mem_reject"),
          revoked: false,
          role: "owner",
          scopes: ["workspace:read"],
          secret: "peal_sk_synthetic_mem_reject_001",
          userId: UserId.make(aliceId),
          workspaceId,
        });
        const memKeyRes = yield* Effect.promise(() =>
          handler(
            new Request(`${apiUrl}/api/account/export`, {
              headers: { authorization: "Bearer peal_sk_synthetic_mem_reject_001" },
              method: "GET",
            }),
          ),
        );
        expect(memKeyRes.status).toBe(403);
      }),
  );
});
