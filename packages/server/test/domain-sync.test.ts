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
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { OperationalStore, OperationalStoreMemory } from "../src/db/OperationalStore.ts";
import { syncDomainCommandPayload } from "../src/http/DomainSync.ts";
import { PealServerRoutes } from "../src/http/PealHttpServer.ts";
import {
  MailDeliveryError,
  Mailer,
  MailerMemory,
  ReconnectAlertsLive,
} from "../src/mail/Mailer.ts";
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
  readonly strictDomainSync: boolean;
}) => {
  const mailerLayer = options.mailerLayer ?? MailerMemory;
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
    OperationalStoreMemory,
    mailerLayer,
    PostHogServiceMemory,
    baseConfig,
  );

  const vaultLayer = TokenVaultLive.pipe(Layer.provide(coreInfra));
  const infra = Layer.mergeAll(coreInfra, vaultLayer);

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

  const seedTokens = Layer.effectDiscard(
    Effect.gen(function* () {
      const auth = yield* AuthService;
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

  return {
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
          yield* peal.InviteMember(
            new InviteMember({
              email: "member@sync.example",
              invitationId: InvitationId.make("inv_full_1"),
              role: "editor",
              workspaceId: wsId,
            }),
            { headers: { authorization: "Bearer o_tok" } },
          );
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

          // InviteMember inviterName fallback chain: actorUserId -> "A workspace owner"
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
          const uidMail = inviteEmails.find((e) => e.to === "uid-fallback@sync.example");
          const anonMail = inviteEmails.find((e) => e.to === "anon-fallback@sync.example");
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

        // Omitted optional services (OperationalStore/TokenVault/Mailer) are clean no-ops
        const minimalLayer = makeMinimalDomainSyncLayer();
        yield* syncDomainCommandPayload({
          commandName: "InviteMember",
          payload: {
            email: "a@b.example",
            invitationId: "inv_min_1",
            role: "editor",
            workspaceId: wsId,
          },
        }).pipe(Effect.provide(minimalLayer));
      }).pipe(Effect.scoped),
  );
});
