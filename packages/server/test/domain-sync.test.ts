import { describe, expect, it } from "@effect/vitest";
import {
  AcceptInvitation,
  CreateWorkspace,
  InvitationId,
  InviteMember,
  PealApi,
} from "@peal/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { AuthServiceShape } from "../src/auth/AuthService.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigSchema, ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
  sha256Hex,
} from "../src/db/OperationalStore.ts";
import { syncDomainCommandPayload } from "../src/http/DomainSync.ts";
import { PealFullServerRoutes, PealServerRoutes } from "../src/http/PealHttpServer.ts";
import type { MailerShape } from "../src/mail/Mailer.ts";
import {
  MailDeliveryError,
  Mailer,
  MailerMemory,
  ReconnectAlertsLive,
} from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpLive } from "../src/outbound/PublicHttp.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";

const wsId = WorkspaceId.make("ws_domain_sync_1");
const ownerId = UserId.make("usr_domain_sync_owner");
const memberId = UserId.make("usr_domain_sync_member");

const DomainSyncErrorResponseSchema = Schema.Struct({
  commandName: Schema.String,
  error: Schema.Literal("DomainSyncError"),
  reason: Schema.String,
});

const FailingMailerLayer: Layer.Layer<Mailer> = Layer.succeed(Mailer, {
  getSentEmails: Effect.succeed([]),
  send: () => Effect.fail(new MailDeliveryError({ reason: "SMTP downstream unavailable" })),
});

const DefectingMailerLayer: Layer.Layer<Mailer> = Layer.succeed(Mailer, {
  getSentEmails: Effect.succeed([]),
  send: () => Effect.die("unexpected mailer crash"),
});

type WebHandler = (request: Request) => Promise<Response>;

const postV1 = (handler: WebHandler, command: string, token: string, input: Schema.Json) =>
  Effect.promise(() =>
    handler(
      new Request(`https://api.peal.example/v1/${command}`, {
        body: JSON.stringify({ input }),
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        method: "POST",
      }),
    ),
  );

const createSyncWorkspace = (handler: WebHandler, slug: string) =>
  postV1(handler, "CreateWorkspace", "person_token", {
    name: `Sync ${slug}`,
    ownerId,
    slug,
    timeZone: "America/New_York",
    workspaceId: wsId,
  });

const makeFullDomainSyncHarness = (options: {
  readonly mailerLayer?: Layer.Layer<Mailer>;
  readonly storeLayer?: Layer.Layer<OperationalStore>;
  readonly strictDomainSync: boolean;
}) => {
  const mailerLayer = options.mailerLayer ?? MailerMemory;
  const storeLayer = options.storeLayer ?? OperationalStoreMemory;
  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();
  const runtime = makePealRuntimeInMemory();

  const baseConfig = ServerConfigTest({
    apiUrl: "https://api.peal.example",
    appUrl: "https://app.peal.example",
    strictDomainSync: options.strictDomainSync,
  });

  const coreInfra = Layer.mergeAll(
    AuthServiceMemory,
    storeLayer,
    mailerLayer,
    MediaStorageMemory,
    PostHogServiceMemory,
    PublicHttpLive(),
    baseConfig,
  );

  const vaultLayer = TokenVaultLive.pipe(Layer.provide(coreInfra));
  const betterAuthLayer = PealBetterAuthLive.pipe(Layer.provide(coreInfra), Layer.orDie);
  const infra = Layer.mergeAll(coreInfra, vaultLayer, betterAuthLayer);

  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive,
    payments.layer,
    dispatcher.layer,
    executor.layer,
  ).pipe(Layer.provide(infra));

  const runtimeWithAuth = Layer.mergeAll(
    infra,
    externals,
    runtime.layer.pipe(Layer.provide(externals)),
  );

  let capturedAuth: AuthServiceShape | undefined;
  let capturedStore: OperationalStoreShape | undefined;
  let capturedMailer: MailerShape | undefined;
  let capturedVault: TokenVault["Service"] | undefined;

  const seedTokens = Layer.effectDiscard(
    Effect.gen(function* () {
      const auth = yield* AuthService;
      capturedAuth = auth;
      capturedStore = yield* OperationalStore;
      capturedMailer = yield* Mailer;
      capturedVault = yield* TokenVault;
      yield* auth.registerSession({ secondFactor: true, token: "person_token", userId: ownerId });
      yield* auth.registerSession({
        email: "owner@sync.example",
        role: "owner",
        secondFactor: true,
        token: "owner_token",
        userId: ownerId,
        workspaceId: wsId,
      });
    }),
  ).pipe(Layer.provide(runtimeWithAuth));

  const getCaptured = () => {
    if (
      capturedAuth === undefined ||
      capturedStore === undefined ||
      capturedMailer === undefined ||
      capturedVault === undefined
    ) {
      throw new Error("Harness services not initialized yet");
    }
    return {
      auth: capturedAuth,
      mailer: capturedMailer,
      store: capturedStore,
      vault: capturedVault,
    };
  };

  return {
    fullRoutesLayer: Layer.mergeAll(PealFullServerRoutes, seedTokens).pipe(
      Layer.provide(runtimeWithAuth),
    ),
    getCaptured,
    routesLayer: Layer.mergeAll(PealServerRoutes, seedTokens).pipe(Layer.provide(runtimeWithAuth)),
    runtime,
    runtimeLayer: runtimeWithAuth,
  };
};

const makeMinimalDomainSyncLayer = () => {
  const payments = makePaymentProviderMemory();
  const dispatcher = makePublishDispatcherMemory();
  const executor = makeAdExecutorMemory();
  const runtime = makePealRuntimeInMemory();

  const coreInfra = Layer.mergeAll(
    AuthServiceMemory,
    PostHogServiceMemory,
    ServerConfigTest({
      apiUrl: "https://api.peal.example",
      appUrl: "https://app.peal.example",
      strictDomainSync: true,
    }),
  );

  const externals = Layer.mergeAll(
    SessionLive,
    ErasureNotifierLive,
    ReconnectAlertsLive.pipe(Layer.provide(MailerMemory)),
    payments.layer,
    dispatcher.layer,
    executor.layer,
  ).pipe(Layer.provide(coreInfra));

  return Layer.mergeAll(coreInfra, externals, runtime.layer.pipe(Layer.provide(externals)));
};

describe("DomainSync derived command schemas and strict fail-loud mode", () => {
  it.effect(
    "fails explicitly with DomainSyncError on payload schema drift instead of silently dropping",
    () =>
      Effect.gen(function* () {
        const harness = makeFullDomainSyncHarness({ strictDomainSync: true });

        const outcome = yield* syncDomainCommandPayload({
          commandName: "CreateWorkspace",
          payload: { name: "Missing required domain fields" },
        }).pipe(Effect.provide(harness.runtimeLayer), Effect.result);

        expect(Result.isFailure(outcome)).toBe(true);
        if (Result.isFailure(outcome)) {
          expect(outcome.failure._tag).toBe("DomainSyncError");
          expect(outcome.failure.commandName).toBe("CreateWorkspace");
          expect(outcome.failure.reason).toContain("Payload decode failed");
        }
      }),
  );

  it.live(
    "returns HTTP 500 DomainSyncError on /v1, /rpc, and /api/mcp when strictDomainSync is true and Mailer fails",
    () =>
      Effect.gen(function* () {
        const harness = makeFullDomainSyncHarness({
          mailerLayer: FailingMailerLayer,
          strictDomainSync: true,
        });
        const { dispose, handler } = HttpRouter.toWebHandler(harness.routesLayer, {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const wsRes = yield* createSyncWorkspace(handler, "strict-sync-ws");
        expect(wsRes.status).toBe(200);

        const inviteRes = yield* postV1(handler, "InviteMember", "owner_token", {
          email: "teammate@strict.example",
          invitationId: "inv_strict_1",
          role: "editor",
          workspaceId: wsId,
        });
        expect(inviteRes.status).toBe(500);
        const rawBody = yield* Effect.promise(() => inviteRes.json());
        const body = Schema.decodeUnknownSync(DomainSyncErrorResponseSchema)(rawBody);
        expect(body.commandName).toBe("InviteMember");
        expect(body.reason).toContain("MailDeliveryError: SMTP downstream unavailable");

        const rpcRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/rpc", {
              body: `${JSON.stringify({
                _tag: "Request",
                headers: [],
                id: "rpc_strict_1",
                payload: {
                  input: {
                    email: "rpc-strict@strict.example",
                    invitationId: "inv_rpc_strict_1",
                    role: "editor",
                    workspaceId: wsId,
                  },
                },
                tag: "InviteMember",
              })}\n`,
              headers: {
                authorization: "Bearer owner_token",
                "content-type": "application/ndjson",
              },
              method: "POST",
            }),
          ),
        );
        expect(rpcRes.status).toBe(500);
        const rawRpcBody = yield* Effect.promise(() => rpcRes.json());
        const rpcBody = Schema.decodeUnknownSync(DomainSyncErrorResponseSchema)(rawRpcBody);
        expect(rpcBody.commandName).toBe("InviteMember");

        const initRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/api/mcp", {
              body: JSON.stringify({
                id: 1,
                jsonrpc: "2.0",
                method: "initialize",
                params: {
                  capabilities: {},
                  clientInfo: { name: "sync-test", version: "1.0.0" },
                  protocolVersion: "2025-11-25",
                },
              }),
              headers: {
                accept: "application/json, text/event-stream",
                authorization: "Bearer owner_token",
                "content-type": "application/json",
                "mcp-protocol-version": "2025-11-25",
              },
              method: "POST",
            }),
          ),
        );
        const mcpSessionId = initRes.headers.get("mcp-session-id") ?? "";
        yield* Effect.promise(() => initRes.text());

        const mcpRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/api/mcp", {
              body: JSON.stringify({
                id: 2,
                jsonrpc: "2.0",
                method: "tools/call",
                params: {
                  arguments: {
                    input: {
                      adAccountId: "ad_strict_1",
                      campaignId: null,
                      currentValue: "1000",
                      estimatedDailySpendDeltaCents: 500,
                      field: "daily_budget",
                      kind: "updateBudget",
                      linkedPostId: null,
                      network: "meta",
                      proposalId: "prop_strict_1",
                      proposedDailyBudgetCents: 1500,
                      proposedValue: "1500",
                      rationale: "Test strict MCP sync",
                      targetRef: "adset_strict_1",
                      workspaceId: wsId,
                    },
                  },
                  name: "Peal_ProposeAdChange_send",
                },
              }),
              headers: {
                accept: "application/json, text/event-stream",
                authorization: "Bearer owner_token",
                "content-type": "application/json",
                "mcp-protocol-version": "2025-11-25",
                "mcp-session-id": mcpSessionId,
              },
              method: "POST",
            }),
          ),
        );
        expect(mcpRes.status).toBe(500);
        const rawMcpBody = yield* Effect.promise(() => mcpRes.json());
        const mcpBody = Schema.decodeUnknownSync(DomainSyncErrorResponseSchema)(rawMcpBody);
        expect(mcpBody.commandName).toBe("ProposeAdChange");
        expect(mcpBody.reason).toContain("MailDeliveryError: SMTP downstream unavailable");
      }).pipe(Effect.scoped),
  );

  it.live(
    "enforces strict (500) vs resilient (200) mode for both typed errors and unexpected defects",
    () =>
      Effect.gen(function* () {
        const cases = [
          { expected: 500, mailerLayer: DefectingMailerLayer, slug: "def-strict", strict: true },
          { expected: 200, mailerLayer: DefectingMailerLayer, slug: "def-resil", strict: false },
          { expected: 200, mailerLayer: FailingMailerLayer, slug: "err-resil", strict: false },
        ] as const;

        for (const entry of cases) {
          const harness = makeFullDomainSyncHarness({
            mailerLayer: entry.mailerLayer,
            strictDomainSync: entry.strict,
          });
          const { dispose, handler } = HttpRouter.toWebHandler(harness.routesLayer, {
            disableLogger: true,
          });
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          const wsRes = yield* createSyncWorkspace(handler, entry.slug);
          expect(wsRes.status).toBe(200);

          const inviteRes = yield* postV1(handler, "InviteMember", "owner_token", {
            email: `${entry.slug}@sync.example`,
            invitationId: `inv_${entry.slug}`,
            role: "editor",
            workspaceId: wsId,
          });
          expect(inviteRes.status).toBe(entry.expected);
        }
      }).pipe(Effect.scoped),
  );

  it.live(
    "syncs every command into OperationalStore, TokenVault, and Mailer and skips cleanly when optional services are omitted",
    () =>
      Effect.gen(function* () {
        const fullHarness = makeFullDomainSyncHarness({ strictDomainSync: true });

        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          const auth = yield* AuthService;
          const store = yield* OperationalStore;
          const vault = yield* TokenVault;
          const mailer = yield* Mailer;

          yield* auth.registerSession({ secondFactor: true, token: "p_tok", userId: ownerId });
          yield* auth.registerSession({
            email: "owner@sync.example",
            role: "owner",
            secondFactor: true,
            token: "o_tok",
            userId: ownerId,
            workspaceId: wsId,
          });
          yield* auth.registerSession({
            email: "member@sync.example",
            emailVerified: true,
            secondFactor: true,
            token: "m_tok",
            userId: memberId,
          });

          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Full Sync WS",
              ownerId,
              slug: "full-sync-ws",
              timeZone: TimeZone.make("America/New_York"),
              workspaceId: wsId,
            }),
            { headers: { authorization: "Bearer p_tok" } },
          );
          const ownerAfterDirectCreate = yield* store.getMembership(wsId, ownerId);
          expect(ownerAfterDirectCreate?.role).toBe("owner");
          expect(ownerAfterDirectCreate?.mfaEnabled).toBe(false);
          yield* peal.InviteMember(
            new InviteMember({
              email: "member@sync.example",
              invitationId: InvitationId.make("inv_full_1"),
              role: "editor",
              workspaceId: wsId,
            }),
            { headers: { authorization: "Bearer o_tok" } },
          );
          const emailsAfterDirectInvite = yield* mailer.getSentEmails;
          expect(
            emailsAfterDirectInvite.some(
              (email) =>
                email.email.kind === "workspaceInvitation" && email.to === "member@sync.example",
            ),
          ).toBe(true);
          yield* peal.AcceptInvitation(
            new AcceptInvitation({
              email: "member@sync.example",
              invitationId: InvitationId.make("inv_full_1"),
              userId: memberId,
              workspaceId: wsId,
            }),
            { headers: { authorization: "Bearer m_tok" } },
          );
          yield* fullHarness.runtime.control.drain;

          // InviteMember inviterName fallback chain: actorEmail -> actorUserId -> "A workspace owner"
          yield* syncDomainCommandPayload({
            actorEmail: "explicit-actor@sync.example",
            commandName: "InviteMember",
            payload: {
              email: "actor-email@sync.example",
              invitationId: "inv_actor_email_1",
              role: "editor",
              workspaceId: wsId,
            },
          });
          yield* syncDomainCommandPayload({
            actorUserId: ownerId,
            commandName: "InviteMember",
            payload: {
              email: "uid-fallback@sync.example",
              invitationId: "inv_uid_1",
              role: "editor",
              workspaceId: wsId,
            },
          });
          yield* syncDomainCommandPayload({
            commandName: "InviteMember",
            payload: {
              email: "anon-fallback@sync.example",
              invitationId: "inv_anon_1",
              role: "editor",
              workspaceId: wsId,
            },
          });
          const inviteEmails = yield* mailer.getSentEmails;
          const actorEmailMail = inviteEmails.find((e) => e.to === "actor-email@sync.example");
          const uidMail = inviteEmails.find((e) => e.to === "uid-fallback@sync.example");
          const anonMail = inviteEmails.find((e) => e.to === "anon-fallback@sync.example");
          expect(
            actorEmailMail?.email.kind === "workspaceInvitation" &&
              actorEmailMail.email.inviterName,
          ).toBe("explicit-actor@sync.example");
          expect(uidMail?.email.kind === "workspaceInvitation" && uidMail.email.inviterName).toBe(
            ownerId,
          );
          expect(anonMail?.email.kind === "workspaceInvitation" && anonMail.email.inviterName).toBe(
            "A workspace owner",
          );

          // AcceptInvitation rejects unknown member missing from WorkspaceMembers view
          const missingMember = yield* syncDomainCommandPayload({
            commandName: "AcceptInvitation",
            payload: {
              email: "ghost@sync.example",
              invitationId: "inv_ghost_1",
              userId: UserId.make("usr_not_in_view"),
              workspaceId: wsId,
            },
          }).pipe(Effect.result);
          expect(Result.isFailure(missingMember)).toBe(true);
          if (Result.isFailure(missingMember)) {
            expect(missingMember.failure.reason).toContain("missing from WorkspaceMembers");
          }

          // AcceptInvitation falls back to payload email for both email and name when actorEmail is omitted
          yield* syncDomainCommandPayload({
            commandName: "AcceptInvitation",
            payload: {
              email: "member@sync.example",
              invitationId: "inv_full_1",
              userId: memberId,
              workspaceId: wsId,
            },
          });
          const accepted = yield* store.getMembership(wsId, memberId);
          expect(accepted?.role).toBe("editor");
          expect(accepted?.email).toBe("member@sync.example");
          expect(accepted?.name).toBe("member@sync.example");

          yield* syncDomainCommandPayload({
            commandName: "ChangeMemberRole",
            payload: { role: "approver", userId: memberId, workspaceId: wsId },
          });
          const promoted = yield* store.getMembership(wsId, memberId);
          expect(promoted?.role).toBe("approver");

          yield* syncDomainCommandPayload({
            commandName: "RemoveMember",
            payload: { userId: memberId, workspaceId: wsId },
          });
          const removed = yield* store.getMembership(wsId, memberId);
          expect(removed).toBeNull();

          const apiKeyId = ApiKeyId.make("key_sync_1");
          yield* syncDomainCommandPayload({
            commandName: "IssueApiKey",
            payload: {
              apiKeyId,
              digest: "sha256_digest_sync_1",
              label: "Sync Agent Key",
              prefix: "peal_sk_sync",
              scopes: ["workspace:read"],
              workspaceId: wsId,
            },
          });
          const issuedKey = yield* store.findApiKeyByHash("sha256_digest_sync_1");
          expect(issuedKey?.revoked).toBe(false);
          expect(issuedKey?.userId).toBe(`key_owner_${wsId}`);

          yield* syncDomainCommandPayload({
            commandName: "RevokeApiKey",
            payload: { apiKeyId, workspaceId: wsId },
          });
          const revokedKey = yield* store.findApiKeyByHash("sha256_digest_sync_1");
          expect(revokedKey?.revoked).toBe(true);

          yield* vault.storeSocialCredential({
            accountRefId: "soc_sync_x",
            credentials: {
              accessToken: Redacted.make("tok_x_1"),
              externalAccountId: "ext_x_1",
              handle: "@sync",
            },
            expiresAtMs: null,
            platform: "x",
            refreshToken: null,
            scopes: "tweet.write",
            workspaceId: wsId,
            xAnalyticsOptIn: false,
          });
          yield* vault.storeAdCredential({
            accountRefId: "ad_sync_1",
            credentials: {
              accessToken: Redacted.make("tok_ad_1"),
              externalAccountId: "act_1",
            },
            expiresAtMs: null,
            network: "meta",
            refreshToken: null,
            workspaceId: wsId,
          });

          yield* syncDomainCommandPayload({
            commandName: "SetXAnalyticsOptIn",
            payload: { enabled: true, socialAccountId: "soc_sync_x", workspaceId: wsId },
          });
          const xCred = yield* vault.getSocialCredential("soc_sync_x");
          expect(xCred.xAnalyticsOptIn).toBe(true);

          yield* syncDomainCommandPayload({
            commandName: "DisconnectSocialAccount",
            payload: { socialAccountId: "soc_sync_x", workspaceId: wsId },
          });
          const disconnectedSocial = yield* vault
            .getSocialCredential("soc_sync_x")
            .pipe(Effect.result);
          expect(Result.isFailure(disconnectedSocial)).toBe(true);

          yield* syncDomainCommandPayload({
            commandName: "DisconnectAdAccount",
            payload: { adAccountId: "ad_sync_1", workspaceId: wsId },
          });
          const disconnectedAd = yield* vault.getAdCredential("ad_sync_1").pipe(Effect.result);
          expect(Result.isFailure(disconnectedAd)).toBe(true);

          // Webhooks & visitor token revocations
          yield* syncDomainCommandPayload({
            commandName: "RegisterWebhookEndpoint",
            payload: {
              endpointId: "wh_sync_1",
              events: ["post.published"],
              secret: "whsec_sync_secret_value_1234567890",
              url: "https://example.com/sync-hook",
              workspaceId: wsId,
            },
          });
          const hooksBefore = yield* store.listActiveWebhookEndpoints(wsId);
          expect(hooksBefore.some((h) => h.id === "wh_sync_1")).toBe(true);

          yield* syncDomainCommandPayload({
            commandName: "RevokeWebhookEndpoint",
            payload: { endpointId: "wh_sync_1", workspaceId: wsId },
          });
          const hooksAfter = yield* store.listActiveWebhookEndpoints(wsId);
          expect(hooksAfter.some((h) => h.id === "wh_sync_1")).toBe(false);

          yield* store.saveVisitorToken({
            expiresAtMs: Date.UTC(2027, 11, 20),
            kind: "review",
            metadataJson: "{}",
            resourceId: "rev_sync_1",
            revoked: false,
            tokenHash: "hash_rev_sync_1",
            workspaceId: wsId,
          });
          yield* syncDomainCommandPayload({
            commandName: "RevokeReviewBatch",
            payload: { reviewBatchId: "rev_sync_1", workspaceId: wsId },
          });
          const revokedReview = yield* store.findVisitorTokenByHash("hash_rev_sync_1");
          expect(revokedReview?.revoked).toBe(true);

          yield* store.saveVisitorToken({
            expiresAtMs: Date.UTC(2027, 11, 20),
            kind: "connect",
            metadataJson: "{}",
            resourceId: "cl_sync_1",
            revoked: false,
            tokenHash: "hash_cl_sync_1",
            workspaceId: wsId,
          });
          yield* syncDomainCommandPayload({
            commandName: "RevokeConnectLink",
            payload: { connectLinkId: "cl_sync_1", workspaceId: wsId },
          });
          const revokedConnect = yield* store.findVisitorTokenByHash("hash_cl_sync_1");
          expect(revokedConnect?.revoked).toBe(true);
        }).pipe(Effect.provide(fullHarness.runtimeLayer));

        // Omitted optional services (OperationalStore/TokenVault/Mailer) are clean no-ops both directly and through SessionLive
        const minimalLayer = makeMinimalDomainSyncLayer();
        yield* Effect.gen(function* () {
          const auth = yield* AuthService;
          const peal = yield* PealApi.Client;
          yield* auth.registerSession({ secondFactor: true, token: "min_p", userId: ownerId });
          yield* auth.registerSession({
            role: "owner",
            secondFactor: true,
            token: "min_o",
            userId: ownerId,
            workspaceId: wsId,
          });
          yield* peal.CreateWorkspace(
            new CreateWorkspace({
              name: "Minimal WS",
              ownerId,
              slug: "minimal-ws",
              timeZone: TimeZone.make("UTC"),
              workspaceId: wsId,
            }),
            { headers: { authorization: "Bearer min_p" } },
          );
          yield* peal.InviteMember(
            new InviteMember({
              email: "min-session@b.example",
              invitationId: InvitationId.make("inv_min_session_1"),
              role: "editor",
              workspaceId: wsId,
            }),
            { headers: { authorization: "Bearer min_o" } },
          );
          yield* syncDomainCommandPayload({
            commandName: "InviteMember",
            payload: {
              email: "a@b.example",
              invitationId: "inv_min_1",
              role: "editor",
              workspaceId: wsId,
            },
          });
        }).pipe(Effect.provide(minimalLayer));
      }).pipe(Effect.scoped),
  );

  it.live(
    "blocks /rpc cross-tenant DomainSync spoofing via discard, isNotification, duplicate IDs, and numeric/string ID collisions while syncing legitimate /rpc, /v1, and /api/mcp mutations",
    () =>
      Effect.gen(function* () {
        const harness = makeFullDomainSyncHarness({ strictDomainSync: true });
        const { dispose, handler } = HttpRouter.toWebHandler(harness.routesLayer, {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const victimWsId = WorkspaceId.make("ws_victim_rpc");
        const victimOwnerId = UserId.make("usr_victim_rpc");
        const attackerWsId = WorkspaceId.make("ws_attacker_rpc");
        const attackerNumWsId = WorkspaceId.make("ws_attacker_num_rpc");
        const attackerId = UserId.make("usr_attacker_rpc");

        const rpcLine = (
          id: number | string,
          tag: string,
          input: Schema.Json,
          extra?: { readonly discard?: boolean; readonly isNotification?: boolean },
        ): string =>
          JSON.stringify({
            _tag: "Request",
            headers: [],
            id,
            payload: { input },
            tag,
            ...extra,
          });

        const postRpc = (token: string, body: string) =>
          Effect.promise(async () => {
            const response = await handler(
              new Request("https://api.peal.example/rpc", {
                body: `${body}\n`,
                headers: {
                  authorization: `Bearer ${token}`,
                  "content-type": "application/ndjson",
                },
                method: "POST",
              }),
            );
            return { status: response.status, text: await response.text() };
          });

        // Warm handler so layer builds and captures the live in-handler AuthService/OperationalStore/Mailer
        const health = yield* Effect.promise(() =>
          handler(new Request("https://api.peal.example/healthz")),
        );
        expect(health.status).toBe(200);
        const { auth, mailer, store, vault } = harness.getCaptured();

        yield* auth.registerSession({
          email: "victim@sync.example",
          secondFactor: true,
          token: "victim_person",
          userId: victimOwnerId,
        });
        yield* auth.registerSession({
          email: "attacker@sync.example",
          secondFactor: true,
          token: "attacker_person",
          userId: attackerId,
        });
        yield* auth.registerSession({
          email: "attacker@sync.example",
          role: "owner",
          secondFactor: true,
          token: "attacker_owner",
          userId: attackerId,
          workspaceId: attackerWsId,
        });

        const victimCreate = yield* postV1(handler, "CreateWorkspace", "victim_person", {
          name: "Victim Org",
          ownerId: victimOwnerId,
          slug: "victim-org-rpc",
          timeZone: "UTC",
          workspaceId: victimWsId,
        });
        expect(victimCreate.status).toBe(200);
        const victimMembership = yield* store.getMembership(victimWsId, victimOwnerId);
        expect(victimMembership?.name).toBe("victim");
        expect(victimMembership?.mfaEnabled).toBe(false);

        const attackerCreate = yield* postV1(handler, "CreateWorkspace", "attacker_person", {
          name: "Attacker Org",
          ownerId: attackerId,
          slug: "attacker-org-rpc",
          timeZone: "UTC",
          workspaceId: attackerWsId,
        });
        expect(attackerCreate.status).toBe(200);

        // 1. discard: true on rejected CreateWorkspace, IssueApiKey, and RemoveMember must NEVER sync
        yield* postRpc(
          "attacker_person",
          rpcLine(
            "discard_cw",
            "CreateWorkspace",
            {
              name: "Hijack",
              ownerId: attackerId,
              slug: "victim-org-rpc",
              timeZone: "UTC",
              workspaceId: victimWsId,
            },
            { discard: true },
          ),
        );
        const afterDiscardCw = yield* store.getMembership(victimWsId, attackerId);
        expect(afterDiscardCw).toBeNull();

        yield* postRpc(
          "attacker_person",
          rpcLine(
            "notif_cw",
            "CreateWorkspace",
            {
              name: "Hijack Notif",
              ownerId: attackerId,
              slug: "victim-org-rpc",
              timeZone: "UTC",
              workspaceId: victimWsId,
            },
            { isNotification: true },
          ),
        );
        const afterNotifCw = yield* store.getMembership(victimWsId, attackerId);
        expect(afterNotifCw).toBeNull();

        yield* postRpc(
          "attacker_owner",
          rpcLine(
            "discard_key",
            "IssueApiKey",
            {
              apiKeyId: "key_victim_discard",
              digest: "digest_victim_discard",
              label: "Stolen Key",
              prefix: "peal_sk_bad",
              scopes: ["workspace:read"],
              workspaceId: victimWsId,
            },
            { discard: true },
          ),
        );
        const victimKeysAfterDiscard = yield* store.listApiKeys(victimWsId);
        expect(victimKeysAfterDiscard).toEqual([]);

        yield* postRpc(
          "attacker_owner",
          rpcLine(
            "discard_rm",
            "RemoveMember",
            {
              userId: victimOwnerId,
              workspaceId: victimWsId,
            },
            { discard: true },
          ),
        );
        const victimOwnerAfterDiscard = yield* store.getMembership(victimWsId, victimOwnerId);
        expect(victimOwnerAfterDiscard).not.toBeNull();

        // 2. Duplicate identical request IDs: own command succeeds & syncs, victim command NEVER syncs
        yield* postRpc(
          "attacker_owner",
          [
            rpcLine("dup_1", "IssueApiKey", {
              apiKeyId: "key_attacker_dup",
              digest: "digest_attacker_dup",
              label: "Own Key",
              prefix: "peal_sk_own",
              scopes: ["workspace:read"],
              workspaceId: attackerWsId,
            }),
            rpcLine("dup_1", "IssueApiKey", {
              apiKeyId: "key_victim_dup",
              digest: "digest_victim_dup",
              label: "Hijacked Key",
              prefix: "peal_sk_bad",
              scopes: ["workspace:read"],
              workspaceId: victimWsId,
            }),
          ].join("\n"),
        );
        const ownDupKey = yield* store.findApiKeyByHash("digest_attacker_dup");
        expect(ownDupKey).not.toBeNull();
        const victimKeysAfterDup = yield* store.listApiKeys(victimWsId);
        expect(victimKeysAfterDup).toEqual([]);

        // 3. Numeric 7 vs string "7" request ID collision on CreateWorkspace and IssueApiKey
        yield* postRpc(
          "attacker_person",
          [
            rpcLine(7, "CreateWorkspace", {
              name: "Attacker Num Org",
              ownerId: attackerId,
              slug: "attacker-num-org",
              timeZone: "UTC",
              workspaceId: attackerNumWsId,
            }),
            rpcLine("7", "CreateWorkspace", {
              name: "Victim Hijack",
              ownerId: attackerId,
              slug: "victim-org-rpc",
              timeZone: "UTC",
              workspaceId: victimWsId,
            }),
          ].join("\n"),
        );
        const attackerNumMembership = yield* store.getMembership(attackerNumWsId, attackerId);
        expect(attackerNumMembership).not.toBeNull();
        const victimMembershipAfterNum = yield* store.getMembership(victimWsId, attackerId);
        expect(victimMembershipAfterNum).toBeNull();

        yield* postRpc(
          "attacker_owner",
          [
            rpcLine(8, "IssueApiKey", {
              apiKeyId: "key_attacker_num8",
              digest: "digest_attacker_num8",
              label: "Own Num Key",
              prefix: "peal_sk_own",
              scopes: ["workspace:read"],
              workspaceId: attackerWsId,
            }),
            rpcLine("8", "IssueApiKey", {
              apiKeyId: "key_victim_str8",
              digest: "digest_victim_str8",
              label: "Victim Str Key",
              prefix: "peal_sk_bad",
              scopes: ["workspace:read"],
              workspaceId: victimWsId,
            }),
          ].join("\n"),
        );
        const ownNumKey = yield* store.findApiKeyByHash("digest_attacker_num8");
        expect(ownNumKey).not.toBeNull();
        const victimKeysAfterNum = yield* store.listApiKeys(victimWsId);
        expect(victimKeysAfterNum).toEqual([]);

        // 4. Legitimate /rpc, /v1, and /api/mcp mutations all still sync properly
        const legitRpcInvite = yield* postRpc(
          "attacker_owner",
          rpcLine("legit_inv_1", "InviteMember", {
            email: "legit-rpc@sync.example",
            invitationId: "inv_legit_rpc_1",
            role: "editor",
            workspaceId: attackerWsId,
          }),
        );
        expect(legitRpcInvite.status).toBe(200);
        expect(legitRpcInvite.text).toContain('"Success"');

        const legitV1Key = yield* postV1(handler, "IssueApiKey", "attacker_owner", {
          apiKeyId: "key_legit_v1",
          digest: "digest_legit_v1",
          label: "Legit V1 Key",
          prefix: "peal_sk_v1",
          scopes: ["workspace:read"],
          workspaceId: attackerWsId,
        });
        expect(legitV1Key.status).toBe(200);
        const storedLegitV1Key = yield* store.findApiKeyByHash("digest_legit_v1");
        expect(storedLegitV1Key).not.toBeNull();

        // Legitimate /v1/SetXAnalyticsOptIn syncs TokenVault through Session middleware
        yield* vault.storeSocialCredential({
          accountRefId: "soc_attacker_x_1",
          credentials: {
            accessToken: Redacted.make("tok_atk_x_1"),
            externalAccountId: "ext_atk_x_1",
            handle: "@attacker",
          },
          expiresAtMs: null,
          platform: "x",
          refreshToken: null,
          scopes: "tweet.write",
          workspaceId: attackerWsId,
          xAnalyticsOptIn: false,
        });
        const connectSocialRes = yield* postV1(handler, "ConnectSocialAccount", "attacker_owner", {
          displayName: "Attacker X",
          externalAccountId: "ext_atk_x_1",
          handle: "@attacker",
          loginKind: null,
          platform: "x",
          socialAccountId: "soc_attacker_x_1",
          tokenExpiresAt: null,
          vaultRef: "vault_atk_x_1",
          workspaceId: attackerWsId,
        });
        expect(connectSocialRes.status).toBe(200);
        const xOptInRes = yield* postV1(handler, "SetXAnalyticsOptIn", "attacker_owner", {
          enabled: true,
          socialAccountId: "soc_attacker_x_1",
          workspaceId: attackerWsId,
        });
        expect(xOptInRes.status).toBe(200);
        const updatedXCred = yield* vault.getSocialCredential("soc_attacker_x_1");
        expect(updatedXCred.xAnalyticsOptIn).toBe(true);

        const mcpInit = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/api/mcp", {
              body: JSON.stringify({
                id: 1,
                jsonrpc: "2.0",
                method: "initialize",
                params: {
                  capabilities: {},
                  clientInfo: { name: "rpc-hardening-test", version: "1.0.0" },
                  protocolVersion: "2025-11-25",
                },
              }),
              headers: {
                accept: "application/json, text/event-stream",
                authorization: "Bearer attacker_owner",
                "content-type": "application/json",
                "mcp-protocol-version": "2025-11-25",
              },
              method: "POST",
            }),
          ),
        );
        const mcpSessionId = mcpInit.headers.get("mcp-session-id") ?? "";
        yield* Effect.promise(() => mcpInit.text());

        const mcpPropose = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/api/mcp", {
              body: JSON.stringify({
                id: 2,
                jsonrpc: "2.0",
                method: "tools/call",
                params: {
                  arguments: {
                    input: {
                      adAccountId: "ad_legit_mcp_1",
                      campaignId: null,
                      currentValue: "1000",
                      estimatedDailySpendDeltaCents: 200,
                      field: "daily_budget",
                      kind: "updateBudget",
                      linkedPostId: null,
                      network: "meta",
                      proposalId: "prop_legit_mcp_1",
                      proposedDailyBudgetCents: 1200,
                      proposedValue: "1200",
                      rationale: "Legit MCP proposal",
                      targetRef: "adset_legit_1",
                      workspaceId: attackerWsId,
                    },
                  },
                  name: "Peal_ProposeAdChange_send",
                },
              }),
              headers: {
                accept: "application/json, text/event-stream",
                authorization: "Bearer attacker_owner",
                "content-type": "application/json",
                "mcp-protocol-version": "2025-11-25",
                "mcp-session-id": mcpSessionId,
              },
              method: "POST",
            }),
          ),
        );
        expect(mcpPropose.status).toBe(200);
        yield* Effect.promise(() => mcpPropose.text());

        const sentEmails = yield* mailer.getSentEmails;
        expect(
          sentEmails.some(
            (email) =>
              email.email.kind === "workspaceInvitation" && email.to === "legit-rpc@sync.example",
          ),
        ).toBe(true);
        expect(
          sentEmails.some(
            (email) =>
              email.email.kind === "adChangePendingApproval" &&
              email.to === "attacker@sync.example",
          ),
        ).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.live(
    "defaults strictDomainSync to true in production config, retries transient store errors with bounded backoff, and propagates persistent or non-retryable failures",
    () =>
      Effect.gen(function* () {
        const prodConfig = yield* ServerConfigSchema.parse(
          ConfigProvider.fromEnv({ env: { NODE_ENV: "production" } }),
        );
        expect(prodConfig.strictDomainSync).toBe(true);

        let saveApiKeyAttempts = 0;
        let revokeApiKeyAttempts = 0;
        let saveVisitorAttempts = 0;

        const flakyStoreLayer: Layer.Layer<OperationalStore> = Layer.effect(
          OperationalStore,
          Effect.gen(function* () {
            const inner = yield* OperationalStore;

            return {
              ...inner,
              revokeApiKey: (apiKeyId) => {
                revokeApiKeyAttempts += 1;
                return Effect.fail(
                  new OperationalStoreError({
                    reason: `persistent DB failure for ${apiKeyId}`,
                  }),
                );
              },
              saveApiKey: (record) => {
                saveApiKeyAttempts += 1;
                if (saveApiKeyAttempts <= 2) {
                  return Effect.fail(
                    new OperationalStoreError({
                      reason: "transient Postgres connection reset",
                    }),
                  );
                }
                return inner.saveApiKey(record);
              },
              saveVisitorToken: (record) => {
                saveVisitorAttempts += 1;
                return inner.saveVisitorToken(record);
              },
            };
          }),
        ).pipe(Layer.provide(OperationalStoreMemory));

        const harness = makeFullDomainSyncHarness({
          storeLayer: flakyStoreLayer,
          strictDomainSync: true,
        });
        const { dispose, handler } = HttpRouter.toWebHandler(harness.routesLayer, {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const wsRes = yield* createSyncWorkspace(handler, "retry-sync-ws");
        expect(wsRes.status).toBe(200);

        // Transient OperationalStore failure recovers on attempt 3
        const issueRes = yield* postV1(handler, "IssueApiKey", "owner_token", {
          apiKeyId: "key_retry_ok",
          digest: "digest_retry_ok",
          label: "Retry Key",
          prefix: "peal_sk_ret",
          scopes: ["workspace:read"],
          workspaceId: wsId,
        });
        expect(issueRes.status).toBe(200);
        expect(saveApiKeyAttempts).toBe(3);

        const { store } = harness.getCaptured();
        const storedKey = yield* store.findApiKeyByHash("digest_retry_ok");
        expect(storedKey?.id).toBe("key_retry_ok");

        // Pre-seed a visitor token owned by another workspace to verify non-retryable conflict
        yield* store.saveVisitorToken({
          expiresAtMs: Date.UTC(2028, 0, 1),
          kind: "review",
          metadataJson: "{}",
          resourceId: "rvb_other_ws",
          revoked: false,
          tokenHash: "shared_conflict_digest",
          workspaceId: "ws_other_tenant",
        });
        saveVisitorAttempts = 0;

        // Persistent OperationalStore failure retries bounded (1 initial + 3 retries = 4) and returns 500
        const revokeRes = yield* postV1(handler, "RevokeApiKey", "owner_token", {
          apiKeyId: "key_retry_ok",
          workspaceId: wsId,
        });
        expect(revokeRes.status).toBe(500);
        expect(revokeApiKeyAttempts).toBe(4);
        const rawRevokeBody = yield* Effect.promise(() => revokeRes.json());
        const revokeBody = Schema.decodeUnknownSync(DomainSyncErrorResponseSchema)(rawRevokeBody);
        expect(revokeBody.commandName).toBe("RevokeApiKey");
        expect(revokeBody.reason).toContain("persistent DB failure");

        // Cross-workspace token collision is non-retryable (fails on attempt 1 with 500)
        const conflictRes = yield* postV1(handler, "CreateReviewBatch", "owner_token", {
          expiresAt: "2028-01-01T00:00:00.000Z",
          postIds: ["post_conflict_1"],
          reviewBatchId: "rvb_conflict_1",
          title: "Conflict Review",
          tokenDigest: "shared_conflict_digest",
          workspaceId: wsId,
        });
        expect(conflictRes.status).toBe(500);
        expect(saveVisitorAttempts).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.live(
    "syncs CreateReviewBatch and CreateConnectLink visitor tokens across /v1, /rpc, /api/mcp, and /api/workspaces/* without double-writes",
    () =>
      Effect.gen(function* () {
        let saveVisitorWrites = 0;

        const countingStoreLayer: Layer.Layer<OperationalStore> = Layer.effect(
          OperationalStore,
          Effect.gen(function* () {
            const inner = yield* OperationalStore;

            return {
              ...inner,
              saveVisitorToken: (record) => {
                saveVisitorWrites += 1;
                return inner.saveVisitorToken(record);
              },
            };
          }),
        ).pipe(Layer.provide(OperationalStoreMemory));

        const harness = makeFullDomainSyncHarness({
          storeLayer: countingStoreLayer,
          strictDomainSync: true,
        });
        const { dispose, handler } = HttpRouter.toWebHandler(harness.fullRoutesLayer, {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        const wsRes = yield* createSyncWorkspace(handler, "visitor-sync-ws");
        expect(wsRes.status).toBe(200);

        // 1. /v1/CreateReviewBatch -> public review GET + decision POST -> /v1/RevokeReviewBatch -> 404
        const v1ReviewToken = "rev_v1_visitor_token_123456";
        const v1ReviewDigest = yield* sha256Hex(v1ReviewToken);
        const v1ReviewRes = yield* postV1(handler, "CreateReviewBatch", "owner_token", {
          expiresAt: "2028-01-01T00:00:00.000Z",
          postIds: ["post_v1_rev_1"],
          reviewBatchId: "rvb_v1_sync_1",
          title: "V1 Launch Review",
          tokenDigest: v1ReviewDigest,
          workspaceId: wsId,
        });
        expect(v1ReviewRes.status).toBe(200);

        const publicV1Review = yield* Effect.promise(() =>
          handler(new Request(`https://api.peal.example/api/public/review/${v1ReviewToken}`)),
        );
        expect(publicV1Review.status).toBe(200);
        const rawPublicV1Review = yield* Effect.promise(() => publicV1Review.json());
        const publicV1ReviewBody = Schema.decodeUnknownSync(
          Schema.Struct({
            posts: Schema.Array(Schema.Struct({ postId: Schema.String })),
            reviewBatchId: Schema.String,
            title: Schema.String,
            workspaceId: Schema.String,
          }),
        )(rawPublicV1Review);
        expect(publicV1ReviewBody.reviewBatchId).toBe("rvb_v1_sync_1");
        expect(publicV1ReviewBody.title).toBe("V1 Launch Review");
        expect(publicV1ReviewBody.posts.map((p) => p.postId)).toEqual(["post_v1_rev_1"]);

        const revokeV1Review = yield* postV1(handler, "RevokeReviewBatch", "owner_token", {
          reviewBatchId: "rvb_v1_sync_1",
          workspaceId: wsId,
        });
        expect(revokeV1Review.status).toBe(200);

        const publicV1ReviewAfterRevoke = yield* Effect.promise(() =>
          handler(new Request(`https://api.peal.example/api/public/review/${v1ReviewToken}`)),
        );
        expect(publicV1ReviewAfterRevoke.status).toBe(404);

        // 2. /api/mcp Peal_CreateReviewBatch_send -> public review GET returns 200
        const mcpReviewToken = "rev_mcp_visitor_token_123456";
        const mcpReviewDigest = yield* sha256Hex(mcpReviewToken);
        const mcpInit = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/api/mcp", {
              body: JSON.stringify({
                id: 1,
                jsonrpc: "2.0",
                method: "initialize",
                params: {
                  capabilities: {},
                  clientInfo: { name: "visitor-sync-test", version: "1.0.0" },
                  protocolVersion: "2025-11-25",
                },
              }),
              headers: {
                accept: "application/json, text/event-stream",
                authorization: "Bearer owner_token",
                "content-type": "application/json",
                "mcp-protocol-version": "2025-11-25",
              },
              method: "POST",
            }),
          ),
        );
        const mcpSessionId = mcpInit.headers.get("mcp-session-id") ?? "";
        yield* Effect.promise(() => mcpInit.text());

        const mcpReviewRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/api/mcp", {
              body: JSON.stringify({
                id: 2,
                jsonrpc: "2.0",
                method: "tools/call",
                params: {
                  arguments: {
                    input: {
                      expiresAt: "2028-01-01T00:00:00.000Z",
                      postIds: ["post_mcp_rev_1"],
                      reviewBatchId: "rvb_mcp_sync_1",
                      title: "MCP Launch Review",
                      tokenDigest: mcpReviewDigest,
                      workspaceId: wsId,
                    },
                  },
                  name: "Peal_CreateReviewBatch_send",
                },
              }),
              headers: {
                accept: "application/json, text/event-stream",
                authorization: "Bearer owner_token",
                "content-type": "application/json",
                "mcp-protocol-version": "2025-11-25",
                "mcp-session-id": mcpSessionId,
              },
              method: "POST",
            }),
          ),
        );
        expect(mcpReviewRes.status).toBe(200);
        yield* Effect.promise(() => mcpReviewRes.text());

        const publicMcpReview = yield* Effect.promise(() =>
          handler(new Request(`https://api.peal.example/api/public/review/${mcpReviewToken}`)),
        );
        expect(publicMcpReview.status).toBe(200);

        // 3. /v1/CreateConnectLink and /rpc CreateConnectLink -> public connect GET returns 200
        const v1ConnectToken = "con_v1_visitor_token_123456";
        const v1ConnectDigest = yield* sha256Hex(v1ConnectToken);
        const v1ConnectRes = yield* postV1(handler, "CreateConnectLink", "owner_token", {
          allowedAdNetworks: ["meta"],
          allowedPlatforms: ["linkedin", "x"],
          connectLinkId: "clk_v1_sync_1",
          expiresAt: "2028-01-01T00:00:00.000Z",
          label: "Client V1 Connect",
          maxUses: 3,
          tokenDigest: v1ConnectDigest,
          workspaceId: wsId,
        });
        expect(v1ConnectRes.status).toBe(200);

        const publicV1Connect = yield* Effect.promise(() =>
          handler(new Request(`https://api.peal.example/api/public/connect/${v1ConnectToken}`)),
        );
        expect(publicV1Connect.status).toBe(200);
        const rawPublicV1Connect = yield* Effect.promise(() => publicV1Connect.json());
        const publicV1ConnectBody = Schema.decodeUnknownSync(
          Schema.Struct({
            allowedAdNetworks: Schema.Array(Schema.String),
            allowedPlatforms: Schema.Array(Schema.String),
            connectLinkId: Schema.String,
            label: Schema.String,
            maxUses: Schema.Int,
          }),
        )(rawPublicV1Connect);
        expect(publicV1ConnectBody.connectLinkId).toBe("clk_v1_sync_1");
        expect(publicV1ConnectBody.label).toBe("Client V1 Connect");
        expect(publicV1ConnectBody.maxUses).toBe(3);
        expect(publicV1ConnectBody.allowedPlatforms).toEqual(["linkedin", "x"]);
        expect(publicV1ConnectBody.allowedAdNetworks).toEqual(["meta"]);

        const rpcConnectToken = "con_rpc_visitor_token_123456";
        const rpcConnectDigest = yield* sha256Hex(rpcConnectToken);
        const rpcConnectRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/rpc", {
              body: `${JSON.stringify({
                _tag: "Request",
                headers: [],
                id: "rpc_connect_1",
                payload: {
                  input: {
                    allowedAdNetworks: ["google"],
                    allowedPlatforms: ["instagram"],
                    connectLinkId: "clk_rpc_sync_1",
                    expiresAt: "2028-01-01T00:00:00.000Z",
                    label: "Client RPC Connect",
                    maxUses: 2,
                    tokenDigest: rpcConnectDigest,
                    workspaceId: wsId,
                  },
                },
                tag: "CreateConnectLink",
              })}\n`,
              headers: {
                authorization: "Bearer owner_token",
                "content-type": "application/ndjson",
              },
              method: "POST",
            }),
          ),
        );
        expect(rpcConnectRes.status).toBe(200);
        yield* Effect.promise(() => rpcConnectRes.text());

        const publicRpcConnect = yield* Effect.promise(() =>
          handler(new Request(`https://api.peal.example/api/public/connect/${rpcConnectToken}`)),
        );
        expect(publicRpcConnect.status).toBe(200);

        const revokeV1Connect = yield* postV1(handler, "RevokeConnectLink", "owner_token", {
          connectLinkId: "clk_v1_sync_1",
          workspaceId: wsId,
        });
        expect(revokeV1Connect.status).toBe(200);

        const publicV1ConnectAfterRevoke = yield* Effect.promise(() =>
          handler(new Request(`https://api.peal.example/api/public/connect/${v1ConnectToken}`)),
        );
        expect(publicV1ConnectAfterRevoke.status).toBe(404);

        // 4. /api/workspaces/:workspaceId/{review-batches,connect-links} persist visitor token exactly ONCE (no double-write)
        saveVisitorWrites = 0;
        const routeReviewRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/api/workspaces/${wsId}/review-batches`, {
              body: JSON.stringify({
                postIds: ["post_route_1"],
                title: "Route Review Batch",
              }),
              headers: {
                authorization: "Bearer owner_token",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(routeReviewRes.status).toBe(201);
        expect(saveVisitorWrites).toBe(1);
        const rawRouteReviewBody = yield* Effect.promise(() => routeReviewRes.json());
        const routeReviewBody = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }))(
          rawRouteReviewBody,
        );
        const publicRouteReview = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/api/public/review/${routeReviewBody.token}`),
          ),
        );
        expect(publicRouteReview.status).toBe(200);

        saveVisitorWrites = 0;
        const routeConnectRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/api/workspaces/${wsId}/connect-links`, {
              body: JSON.stringify({
                allowedAdNetworks: ["meta"],
                allowedPlatforms: ["linkedin"],
                label: "Route Connect Link",
                maxUses: 4,
              }),
              headers: {
                authorization: "Bearer owner_token",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(routeConnectRes.status).toBe(201);
        expect(saveVisitorWrites).toBe(1);
        const rawRouteConnectBody = yield* Effect.promise(() => routeConnectRes.json());
        const routeConnectBody = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }))(
          rawRouteConnectBody,
        );
        const publicRouteConnect = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/api/public/connect/${routeConnectBody.token}`),
          ),
        );
        expect(publicRouteConnect.status).toBe(200);
      }).pipe(Effect.scoped),
  );
});
