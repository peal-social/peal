import { describe, expect, it } from "@effect/vitest";
import type { Session } from "@peal/domain";
import {
  AcceptInvitation,
  ChangeMemberRole,
  ConnectAdAccount,
  ConnectSocialAccount,
  CreateConnectLink,
  CreateReviewBatch,
  CreateWorkspace,
  CurrentActor,
  DisconnectAdAccount,
  DisconnectSocialAccount,
  InvitationId,
  InviteMember,
  IssueApiKey,
  PealApi,
  RegisterWebhookEndpoint,
  RemoveMember,
  RevokeApiKey,
  RevokeConnectLink,
  RevokeReviewBatch,
  RevokeWebhookEndpoint,
  SetXAnalyticsOptIn,
} from "@peal/domain";
import {
  AdAccountId,
  ApiKeyId,
  ConnectLinkId,
  PostId,
  ReviewBatchId,
  SocialAccountId,
  UserId,
  WebhookEndpointId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as ConfigProvider from "effect/ConfigProvider";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { AuthServiceShape } from "../src/auth/AuthService.ts";
import { AuthService, AuthServiceMemory, SessionLive } from "../src/auth/AuthService.ts";
import { PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { TokenVault, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import type { ServerConfigValues } from "../src/config/ServerConfig.ts";
import { ServerConfig, ServerConfigSchema, ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
  sha256Hex,
} from "../src/db/OperationalStore.ts";
import type { DomainSyncErrorSlot } from "../src/http/DomainSync.ts";
import {
  bindDomainSyncServices,
  domainSyncErrorsCounter,
  RequestDomainSyncSlot,
  runSessionDomainSync,
  syncDomainCommandPayload,
} from "../src/http/DomainSync.ts";
import { PealFullServerRoutes, PealServerRoutes } from "../src/http/PealHttpServer.ts";
import { issueShareLink } from "../src/http/ShareLinks.ts";
import type { MailerShape } from "../src/mail/Mailer.ts";
import {
  MailDeliveryError,
  Mailer,
  MailerMemory,
  ReconnectAlertsLive,
} from "../src/mail/Mailer.ts";
import {
  isSafeMediaObjectKey,
  MediaStorageMemory,
  sanitizeFilename,
} from "../src/media/MediaStorage.ts";
import { PublicHttp, PublicHttpFake, PublicHttpLive } from "../src/outbound/PublicHttp.ts";
import { CommittedDomain } from "../src/runtime/CommittedDomain.ts";
import {
  makeAdExecutorMemory,
  makePealRuntimeInMemory,
  makePublishDispatcherMemory,
} from "../src/runtime/PealRuntime.ts";
import { ErasureNotifierLive, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { SessionWithoutMediaCheck } from "./media-harness.ts";
import { inAWeek, linkDigestIn } from "./support/memory-server.ts";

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

const postV1 = (
  handler: WebHandler,
  {
    command,
    input,
    token,
  }: { readonly command: string; readonly input: Schema.Json; readonly token: string },
) =>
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

const makeFullDomainSyncHarness = (options: {
  readonly checkPostMedia?: boolean;
  readonly config?: Partial<ServerConfigValues>;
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
    ...options.config,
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
    options.checkPostMedia === false ? SessionWithoutMediaCheck : SessionLive,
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
  let capturedPeal: Context.Service.Shape<typeof PealApi.Client> | undefined;
  let capturedVault: TokenVault["Service"] | undefined;

  const seedTokens = Layer.effectDiscard(
    Effect.gen(function* () {
      const auth = yield* AuthService;
      capturedAuth = auth;
      capturedStore = yield* OperationalStore;
      capturedMailer = yield* Mailer;
      capturedPeal = yield* PealApi.Client;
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
      capturedPeal === undefined ||
      capturedVault === undefined
    ) {
      throw new Error("Harness services not initialized yet");
    }
    return {
      auth: capturedAuth,
      mailer: capturedMailer,
      peal: capturedPeal,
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

type FullDomainSyncHarness = ReturnType<typeof makeFullDomainSyncHarness>;

/** Creates a workspace under a known id from inside the server process: HTTP callers can't pick one. */
const createWorkspaceAs = (
  harness: FullDomainSyncHarness,
  handler: WebHandler,
  token: string,
  input: { readonly name: string; readonly ownerId: UserId; readonly slug: string },
  workspaceId: WorkspaceId,
) =>
  Effect.gen(function* () {
    // The first request builds the routes and the services they capture.
    yield* Effect.promise(() => handler(new Request("https://api.peal.example/healthz")));
    yield* harness
      .getCaptured()
      .peal.CreateWorkspace(
        new CreateWorkspace({ ...input, timeZone: TimeZone.make("America/New_York"), workspaceId }),
        { headers: Headers.fromInput({ authorization: `Bearer ${token}` }) },
      );
  });

const createSyncWorkspace = (harness: FullDomainSyncHarness, handler: WebHandler, slug: string) =>
  createWorkspaceAs(
    harness,
    handler,
    "person_token",
    { name: `Sync ${slug}`, ownerId, slug },
    wsId,
  );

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
          version: 1,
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
    "keeps InviteMember and ProposeAdChange 200 on Mailer failures/defects while incrementing domainSyncErrorsCounter, and keeps OperationalStore failures strict 500 across /v1, /rpc, and /api/mcp",
    () =>
      Effect.gen(function* () {
        const readErrorCount = (command: string) =>
          Metric.value(Metric.withAttributes(domainSyncErrorsCounter, { command })).pipe(
            Effect.map((state) => state.count),
          );

        const inviteErrorsBefore = yield* readErrorCount("InviteMember");
        const proposeErrorsBefore = yield* readErrorCount("ProposeAdChange");

        const mailHarness = makeFullDomainSyncHarness({
          mailerLayer: FailingMailerLayer,
          strictDomainSync: true,
        });
        const { dispose: disposeMail, handler: mailHandler } = HttpRouter.toWebHandler(
          mailHarness.routesLayer,
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(disposeMail));

        yield* createSyncWorkspace(mailHarness, mailHandler, "mail-best-effort-ws");

        const inviteRes = yield* postV1(mailHandler, {
          command: "InviteMember",
          input: {
            email: "teammate@strict.example",
            invitationId: "inv_strict_1",
            role: "editor",
            workspaceId: wsId,
          },
          token: "owner_token",
        });
        expect(inviteRes.status).toBe(200);

        const rpcRes = yield* Effect.promise(() =>
          mailHandler(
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
        expect(rpcRes.status).toBe(200);

        const initRes = yield* Effect.promise(() =>
          mailHandler(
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
          mailHandler(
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
                      rationale: "Test best-effort mail MCP sync",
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
        expect(mcpRes.status).toBe(200);

        const inviteErrorsAfter = yield* readErrorCount("InviteMember");
        const proposeErrorsAfter = yield* readErrorCount("ProposeAdChange");
        expect(inviteErrorsAfter - inviteErrorsBefore).toBeGreaterThanOrEqual(2);
        expect(proposeErrorsAfter - proposeErrorsBefore).toBeGreaterThanOrEqual(1);

        // Defecting mailer also succeeds (200) without failing already-committed commands
        const defectMailHarness = makeFullDomainSyncHarness({
          mailerLayer: DefectingMailerLayer,
          strictDomainSync: true,
        });
        const { dispose: disposeDefectMail, handler: defectMailHandler } = HttpRouter.toWebHandler(
          defectMailHarness.routesLayer,
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(disposeDefectMail));

        yield* createSyncWorkspace(defectMailHarness, defectMailHandler, "defect-mail-ws");

        const defectInviteRes = yield* postV1(defectMailHandler, {
          command: "InviteMember",
          input: {
            email: "defect-mail@strict.example",
            invitationId: "inv_defect_mail_1",
            role: "editor",
            workspaceId: wsId,
          },
          token: "owner_token",
        });
        expect(defectInviteRes.status).toBe(200);

        // OperationalStore failures MUST remain strict (500) across /v1, /rpc, and /api/mcp
        const failingStoreLayer: Layer.Layer<OperationalStore> = Layer.effect(
          OperationalStore,
          Effect.gen(function* () {
            const inner = yield* OperationalStore;

            return {
              ...inner,
              saveApiKey: () =>
                Effect.fail(new OperationalStoreError({ reason: "DB write unavailable" })),
            };
          }),
        ).pipe(Layer.provide(OperationalStoreMemory));

        const storeHarness = makeFullDomainSyncHarness({
          storeLayer: failingStoreLayer,
          strictDomainSync: true,
        });
        const { dispose: disposeStore, handler: storeHandler } = HttpRouter.toWebHandler(
          storeHarness.routesLayer,
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(disposeStore));

        yield* createSyncWorkspace(storeHarness, storeHandler, "strict-store-ws");

        const storeV1Res = yield* postV1(storeHandler, {
          command: "IssueApiKey",
          input: {
            apiKeyId: "key_strict_v1",
            digest: "digest_strict_v1",
            label: "Strict V1",
            prefix: "peal_sk_v1",
            scopes: ["workspace:read"],
            workspaceId: wsId,
          },
          token: "owner_token",
        });
        expect(storeV1Res.status).toBe(500);
        const rawV1Body = yield* Effect.promise(() => storeV1Res.json());
        const v1Body = Schema.decodeUnknownSync(DomainSyncErrorResponseSchema)(rawV1Body);
        expect(v1Body.commandName).toBe("IssueApiKey");
        expect(v1Body.reason).not.toContain("DB write unavailable");
        expect(v1Body.reason).toContain("create it again under a new ID");

        const storeRpcRes = yield* Effect.promise(() =>
          storeHandler(
            new Request("https://api.peal.example/rpc", {
              body: `${JSON.stringify({
                _tag: "Request",
                headers: [],
                id: "rpc_strict_store_1",
                payload: {
                  input: {
                    apiKeyId: "key_strict_rpc",
                    digest: "digest_strict_rpc",
                    label: "Strict RPC",
                    prefix: "peal_sk_rpc",
                    scopes: ["workspace:read"],
                    workspaceId: wsId,
                  },
                },
                tag: "IssueApiKey",
              })}\n`,
              headers: {
                authorization: "Bearer owner_token",
                "content-type": "application/ndjson",
              },
              method: "POST",
            }),
          ),
        );
        expect(storeRpcRes.status).toBe(500);
        const rawRpcBody = yield* Effect.promise(() => storeRpcRes.json());
        const rpcBody = Schema.decodeUnknownSync(DomainSyncErrorResponseSchema)(rawRpcBody);
        expect(rpcBody.commandName).toBe("IssueApiKey");
      }).pipe(Effect.scoped),
  );

  it.live(
    "enforces strict (500) vs resilient (200) mode for both typed OperationalStore errors and unexpected defects",
    () =>
      Effect.gen(function* () {
        const makeFailingSaveKeyStore = (mode: "defect" | "error"): Layer.Layer<OperationalStore> =>
          Layer.effect(
            OperationalStore,
            Effect.gen(function* () {
              const inner = yield* OperationalStore;

              return {
                ...inner,
                saveApiKey: () =>
                  mode === "defect"
                    ? Effect.die("unexpected operational store crash")
                    : Effect.fail(new OperationalStoreError({ reason: "store write failed" })),
              };
            }),
          ).pipe(Layer.provide(OperationalStoreMemory));

        const cases = [
          { expected: 500, mode: "defect" as const, slug: "def-strict", strict: true },
          { expected: 200, mode: "defect" as const, slug: "def-resil", strict: false },
          { expected: 200, mode: "error" as const, slug: "err-resil", strict: false },
        ] as const;

        for (const entry of cases) {
          const harness = makeFullDomainSyncHarness({
            storeLayer: makeFailingSaveKeyStore(entry.mode),
            strictDomainSync: entry.strict,
          });
          const { dispose, handler } = HttpRouter.toWebHandler(harness.routesLayer, {
            disableLogger: true,
          });
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          yield* createSyncWorkspace(harness, handler, entry.slug);

          const keyRes = yield* postV1(handler, {
            command: "IssueApiKey",
            input: {
              apiKeyId: `key_${entry.slug}`,
              digest: `digest_${entry.slug}`,
              label: `Key ${entry.slug}`,
              prefix: "peal_sk_md",
              scopes: ["workspace:read"],
              workspaceId: wsId,
            },
            token: "owner_token",
          });
          expect(keyRes.status).toBe(entry.expected);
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
                email.email.kind === "workspaceInvitation" &&
                email.to === "member@sync.example" &&
                // People read the workspace's name in the mail and on the page it links to, not its ID.
                email.email.workspaceName !== String(wsId) &&
                email.email.inviteUrl.includes(
                  `name=${encodeURIComponent(email.email.workspaceName)}`,
                ),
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

          const ownerHeaders = { headers: { authorization: "Bearer o_tok" } };

          // The mail names the inviter by email, and never by their raw user ID.
          const invite = (email: string, invitationId: string) =>
            new InviteMember({
              email,
              invitationId: InvitationId.make(invitationId),
              role: "editor",
              workspaceId: wsId,
            });
          yield* peal.InviteMember(
            invite("actor-email@sync.example", "inv_actor_email_1"),
            ownerHeaders,
          );
          yield* peal.InviteMember(invite("uid-fallback@sync.example", "inv_uid_1"), ownerHeaders);
          yield* peal.InviteMember(
            invite("anon-fallback@sync.example", "inv_anon_1"),
            ownerHeaders,
          );
          // Each invitation is mailed once a day. This is the next day.
          yield* store.pruneMailAllowances(Number.MAX_SAFE_INTEGER);
          yield* syncDomainCommandPayload({
            actorEmail: "explicit-actor@sync.example",
            commandName: "InviteMember",
            payload: {
              email: "actor-email@sync.example",
              invitationId: "inv_actor_email_1",
              role: "editor",
              workspaceId: wsId,
            },
            version: 1,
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
            version: 1,
          });
          yield* syncDomainCommandPayload({
            commandName: "InviteMember",
            payload: {
              email: "someone-else@sync.example",
              invitationId: "inv_anon_1",
              role: "owner",
              workspaceId: wsId,
            },
            version: 1,
          });
          const inviteEmails = yield* mailer.getSentEmails;
          const actorEmailMail = inviteEmails.findLast(
            (sent) => sent.to === "actor-email@sync.example",
          );
          const uidMail = inviteEmails.findLast((sent) => sent.to === "uid-fallback@sync.example");
          const anonMail = inviteEmails.findLast(
            (sent) => sent.to === "anon-fallback@sync.example",
          );
          expect(
            actorEmailMail?.email.kind === "workspaceInvitation" &&
              actorEmailMail.email.inviterName,
          ).toBe("explicit-actor@sync.example");
          expect(uidMail?.email.kind === "workspaceInvitation" && uidMail.email.inviterName).toBe(
            "A workspace owner",
          );
          expect(anonMail?.email.kind === "workspaceInvitation" && anonMail.email.inviterName).toBe(
            "A workspace owner",
          );

          // The invitation goes to the committed address, whatever the payload names.
          expect(inviteEmails.some((sent) => sent.to === "someone-else@sync.example")).toBe(false);

          // AcceptInvitation gives nothing to someone the workspace does not count as a member
          yield* syncDomainCommandPayload({
            commandName: "AcceptInvitation",
            payload: {
              email: "ghost@sync.example",
              invitationId: "inv_ghost_1",
              userId: UserId.make("usr_not_in_view"),
              workspaceId: wsId,
            },
            version: 1,
          });
          const ghost = yield* store.getMembership(wsId, "usr_not_in_view");
          expect(ghost).toBeNull();

          const accepted = yield* store.getMembership(wsId, memberId);
          expect(accepted?.role).toBe("editor");
          expect(accepted?.email).toBe("member@sync.example");
          expect(accepted?.name).toBe("member@sync.example");

          yield* peal.ChangeMemberRole(
            new ChangeMemberRole({ role: "approver", userId: memberId, workspaceId: wsId }),
            ownerHeaders,
          );
          const promoted = yield* store.getMembership(wsId, memberId);
          expect(promoted?.role).toBe("approver");

          yield* peal.RemoveMember(
            new RemoveMember({ userId: memberId, workspaceId: wsId }),
            ownerHeaders,
          );
          const removed = yield* store.getMembership(wsId, memberId);
          expect(removed).toBeNull();

          const apiKeyId = ApiKeyId.make("key_sync_1");
          yield* peal.IssueApiKey(
            new IssueApiKey({
              apiKeyId,
              digest: Redacted.make("sha256_digest_sync_1"),
              label: "Sync Agent Key",
              prefix: "peal_sk_sync",
              scopes: ["workspace:read"],
              workspaceId: wsId,
            }),
            ownerHeaders,
          );
          const issuedKey = yield* store.findApiKeyByHash("sha256_digest_sync_1");
          expect(issuedKey?.revoked).toBe(false);
          expect(issuedKey?.userId).toBe(ownerId);

          yield* peal.RevokeApiKey(new RevokeApiKey({ apiKeyId, workspaceId: wsId }), ownerHeaders);
          const revokedKey = yield* store.findApiKeyByHash("sha256_digest_sync_1");
          expect(revokedKey?.revoked).toBe(true);

          const socialAccountId = SocialAccountId.make("soc_sync_x");
          const adAccountId = AdAccountId.make("ad_sync_1");
          yield* vault.storeSocialCredential({
            accountRefId: socialAccountId,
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
            accountRefId: adAccountId,
            credentials: {
              accessToken: Redacted.make("tok_ad_1"),
              externalAccountId: "act_1",
            },
            expiresAtMs: null,
            network: "meta",
            refreshToken: null,
            workspaceId: wsId,
          });
          yield* peal.ConnectSocialAccount(
            new ConnectSocialAccount({
              displayName: "Sync",
              externalAccountId: "ext_x_1",
              handle: "@sync",
              loginKind: null,
              platform: "x",
              socialAccountId,
              tokenExpiresAt: null,
              vaultRef: "vault_x_1",
              workspaceId: wsId,
            }),
            ownerHeaders,
          );
          yield* peal.ConnectAdAccount(
            new ConnectAdAccount({
              adAccountId,
              defaultAttributionWindow: "7d_click",
              displayName: "Sync Ads",
              externalAccountId: "act_1",
              network: "meta",
              vaultRef: "vault_ad_1",
              workspaceId: wsId,
            }),
            ownerHeaders,
          );

          yield* peal.SetXAnalyticsOptIn(
            new SetXAnalyticsOptIn({ enabled: true, socialAccountId, workspaceId: wsId }),
            ownerHeaders,
          );
          const xCred = yield* vault.getSocialCredential("soc_sync_x");
          expect(xCred.xAnalyticsOptIn).toBe(true);

          yield* peal.DisconnectSocialAccount(
            new DisconnectSocialAccount({ socialAccountId, workspaceId: wsId }),
            ownerHeaders,
          );
          const disconnectedSocial = yield* vault
            .getSocialCredential("soc_sync_x")
            .pipe(Effect.result);
          expect(Result.isFailure(disconnectedSocial)).toBe(true);

          yield* peal.DisconnectAdAccount(
            new DisconnectAdAccount({ adAccountId, workspaceId: wsId }),
            ownerHeaders,
          );
          const disconnectedAd = yield* vault.getAdCredential("ad_sync_1").pipe(Effect.result);
          expect(Result.isFailure(disconnectedAd)).toBe(true);

          // Webhooks & visitor token revocations
          const endpointId = WebhookEndpointId.make("wh_sync_1");
          yield* peal.RegisterWebhookEndpoint(
            new RegisterWebhookEndpoint({
              endpointId,
              events: ["post.published"],
              secret: Redacted.make("whsec_sync_secret_value_1234567890"),
              url: "https://example.com/sync-hook",
              workspaceId: wsId,
            }),
            ownerHeaders,
          );
          const hooksBefore = yield* store.listActiveWebhookEndpoints(wsId);
          expect(hooksBefore.some((h) => h.id === "wh_sync_1")).toBe(true);

          yield* peal.RevokeWebhookEndpoint(
            new RevokeWebhookEndpoint({ endpointId, workspaceId: wsId }),
            ownerHeaders,
          );
          const hooksAfter = yield* store.listActiveWebhookEndpoints(wsId);
          expect(hooksAfter.some((h) => h.id === "wh_sync_1")).toBe(false);

          const reviewBatchId = ReviewBatchId.make("rev_sync_1");
          const reviewReceipt = yield* peal.CreateReviewBatch(
            new CreateReviewBatch({
              expiresAt: DateTime.makeUnsafe(inAWeek()),
              postIds: [PostId.make("post_sync_1")],
              reviewBatchId,
              title: "Sync Review",
              workspaceId: wsId,
            }),
            ownerHeaders,
          );
          const reviewDigest = yield* linkDigestIn(reviewReceipt.reply.reviewUrl ?? "");
          expect((yield* store.findVisitorTokenByHash(reviewDigest))?.revoked).toBe(false);
          yield* peal.RevokeReviewBatch(
            new RevokeReviewBatch({ reviewBatchId, workspaceId: wsId }),
            ownerHeaders,
          );
          const revokedReview = yield* store.findVisitorTokenByHash(reviewDigest);
          expect(revokedReview?.revoked).toBe(true);

          const connectLinkId = ConnectLinkId.make("cl_sync_1");
          const connectReceipt = yield* peal.CreateConnectLink(
            new CreateConnectLink({
              allowedAdNetworks: [],
              allowedPlatforms: ["x"],
              connectLinkId,
              expiresAt: DateTime.makeUnsafe(inAWeek()),
              label: "Sync Link",
              maxUses: 1,
              workspaceId: wsId,
            }),
            ownerHeaders,
          );
          const connectDigest = yield* linkDigestIn(connectReceipt.reply.connectUrl ?? "");
          expect((yield* store.findVisitorTokenByHash(connectDigest))?.revoked).toBe(false);
          yield* peal.RevokeConnectLink(
            new RevokeConnectLink({ connectLinkId, workspaceId: wsId }),
            ownerHeaders,
          );
          const revokedConnect = yield* store.findVisitorTokenByHash(connectDigest);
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
            version: 1,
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

        yield* createWorkspaceAs(
          harness,
          handler,
          "victim_person",
          { name: "Victim Org", ownerId: victimOwnerId, slug: "victim-org-rpc" },
          victimWsId,
        );
        const victimMembership = yield* store.getMembership(victimWsId, victimOwnerId);
        expect(victimMembership?.name).toBe("victim");
        expect(victimMembership?.mfaEnabled).toBe(false);

        yield* createWorkspaceAs(
          harness,
          handler,
          "attacker_person",
          { name: "Attacker Org", ownerId: attackerId, slug: "attacker-org-rpc" },
          attackerWsId,
        );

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
        expect(attackerNumMembership).toBeNull();
        const attackerWorkspaces = yield* store.listMembershipsForUser(attackerId);
        expect(attackerWorkspaces.length).toBeGreaterThan(1);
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

        const legitV1Key = yield* postV1(handler, {
          command: "IssueApiKey",
          input: {
            apiKeyId: "key_legit_v1",
            digest: "digest_legit_v1",
            label: "Legit V1 Key",
            prefix: "peal_sk_v1",
            scopes: ["workspace:read"],
            workspaceId: attackerWsId,
          },
          token: "attacker_owner",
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
        const connectSocialRes = yield* postV1(handler, {
          command: "ConnectSocialAccount",
          input: {
            displayName: "Attacker X",
            externalAccountId: "ext_atk_x_1",
            handle: "@attacker",
            loginKind: null,
            platform: "x",
            socialAccountId: "soc_attacker_x_1",
            tokenExpiresAt: null,
            vaultRef: "vault_atk_x_1",
            workspaceId: attackerWsId,
          },
          token: "attacker_owner",
        });
        expect(connectSocialRes.status).toBe(200);
        const xOptInRes = yield* postV1(handler, {
          command: "SetXAnalyticsOptIn",
          input: {
            enabled: true,
            socialAccountId: "soc_attacker_x_1",
            workspaceId: attackerWsId,
          },
          token: "attacker_owner",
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
              email.email.workspaceName === "Attacker Org" &&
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
              revokeApiKey: (_workspaceId, apiKeyId) => {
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

        yield* createSyncWorkspace(harness, handler, "retry-sync-ws");

        // Transient OperationalStore failure recovers on attempt 3
        const issueRes = yield* postV1(handler, {
          command: "IssueApiKey",
          input: {
            apiKeyId: "key_retry_ok",
            digest: "digest_retry_ok",
            label: "Retry Key",
            prefix: "peal_sk_ret",
            scopes: ["workspace:read"],
            workspaceId: wsId,
          },
          token: "owner_token",
        });
        expect(issueRes.status).toBe(200);
        expect(saveApiKeyAttempts).toBe(3);

        const { store } = harness.getCaptured();
        const storedKey = yield* store.findApiKeyByHash("digest_retry_ok");
        expect(storedKey?.id).toBe("key_retry_ok");

        // Pre-seed a visitor token owned by another workspace to verify non-retryable conflict
        const conflictNow = yield* DateTime.now;
        const conflictExpiry = DateTime.add(conflictNow, { days: 7 });
        const config = yield* ServerConfig.pipe(Effect.provide(harness.runtimeLayer));
        const conflictLink = yield* issueShareLink(config, {
          expiresAt: conflictExpiry,
          kind: "review",
          resourceId: "rvb_conflict_1",
          workspaceId: wsId,
        });
        yield* store.saveVisitorToken({
          expiresAtMs: Date.UTC(2028, 0, 1),
          kind: "review",
          metadataJson: "{}",
          resourceId: "rvb_other_ws",
          revoked: false,
          tokenHash: conflictLink.digest,
          workspaceId: "ws_other_tenant",
        });
        saveVisitorAttempts = 0;

        // Persistent OperationalStore failure retries bounded (1 initial + 3 retries = 4) and returns 500
        const revokeRes = yield* postV1(handler, {
          command: "RevokeApiKey",
          input: {
            apiKeyId: "key_retry_ok",
            workspaceId: wsId,
          },
          token: "owner_token",
        });
        expect(revokeRes.status).toBe(500);
        expect(revokeApiKeyAttempts).toBe(4);
        const rawRevokeBody = yield* Effect.promise(() => revokeRes.json());
        const revokeBody = Schema.decodeUnknownSync(DomainSyncErrorResponseSchema)(rawRevokeBody);
        expect(revokeBody.commandName).toBe("RevokeApiKey");
        expect(revokeBody.reason).not.toContain("persistent DB failure");

        // Cross-workspace token collision is non-retryable (fails on attempt 1 with 500)
        const conflictRes = yield* postV1(handler, {
          command: "CreateReviewBatch",
          input: {
            expiresAt: DateTime.formatIso(conflictExpiry),
            postIds: ["post_conflict_1"],
            reviewBatchId: "rvb_conflict_1",
            title: "Conflict Review",
            workspaceId: wsId,
          },
          token: "owner_token",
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

        yield* createSyncWorkspace(harness, handler, "visitor-sync-ws");

        const linkStart = yield* DateTime.now;
        const expiresAt = DateTime.formatIso(DateTime.add(linkStart, { days: 7 }));
        const linkTokenOf = (response: Response) =>
          Effect.map(
            Effect.promise(() => response.text()),
            (text) =>
              /\/(?:review|connect)\/((?:rev|con)_[0-9a-f]{40})/u.exec(text)?.[1] ??
              "no-link-in-reply",
          );

        // 1. /v1/CreateReviewBatch -> public review GET + decision POST -> /v1/RevokeReviewBatch -> 404
        const v1ReviewRes = yield* postV1(handler, {
          command: "CreateReviewBatch",
          input: {
            expiresAt,
            postIds: ["post_v1_rev_1"],
            reviewBatchId: "rvb_v1_sync_1",
            title: "V1 Launch Review",
            workspaceId: wsId,
          },
          token: "owner_token",
        });
        expect(v1ReviewRes.status).toBe(200);
        const v1ReviewToken = yield* linkTokenOf(v1ReviewRes);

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
        expect(publicV1ReviewBody.posts.map((post) => post.postId)).toEqual(["post_v1_rev_1"]);

        const revokeV1Review = yield* postV1(handler, {
          command: "RevokeReviewBatch",
          input: {
            reviewBatchId: "rvb_v1_sync_1",
            workspaceId: wsId,
          },
          token: "owner_token",
        });
        expect(revokeV1Review.status).toBe(200);

        const publicV1ReviewAfterRevoke = yield* Effect.promise(() =>
          handler(new Request(`https://api.peal.example/api/public/review/${v1ReviewToken}`)),
        );
        expect(publicV1ReviewAfterRevoke.status).toBe(404);

        // 2. /api/mcp Peal_CreateReviewBatch_send -> public review GET returns 200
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
                      expiresAt,
                      postIds: ["post_mcp_rev_1"],
                      reviewBatchId: "rvb_mcp_sync_1",
                      title: "MCP Launch Review",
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
        const mcpReviewToken = yield* linkTokenOf(mcpReviewRes);

        const publicMcpReview = yield* Effect.promise(() =>
          handler(new Request(`https://api.peal.example/api/public/review/${mcpReviewToken}`)),
        );
        expect(publicMcpReview.status).toBe(200);

        // 3. /v1/CreateConnectLink and /rpc CreateConnectLink -> public connect GET returns 200
        const v1ConnectRes = yield* postV1(handler, {
          command: "CreateConnectLink",
          input: {
            allowedAdNetworks: ["meta"],
            allowedPlatforms: ["linkedin", "x"],
            connectLinkId: "clk_v1_sync_1",
            expiresAt,
            label: "Client V1 Connect",
            maxUses: 3,
            workspaceId: wsId,
          },
          token: "owner_token",
        });
        expect(v1ConnectRes.status).toBe(200);
        const v1ConnectToken = yield* linkTokenOf(v1ConnectRes);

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
                    expiresAt,
                    label: "Client RPC Connect",
                    maxUses: 2,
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
        const rpcConnectToken = yield* linkTokenOf(rpcConnectRes);

        const publicRpcConnect = yield* Effect.promise(() =>
          handler(new Request(`https://api.peal.example/api/public/connect/${rpcConnectToken}`)),
        );
        expect(publicRpcConnect.status).toBe(200);

        const revokeV1Connect = yield* postV1(handler, {
          command: "RevokeConnectLink",
          input: {
            connectLinkId: "clk_v1_sync_1",
            workspaceId: wsId,
          },
          token: "owner_token",
        });
        expect(revokeV1Connect.status).toBe(200);

        const publicV1ConnectAfterRevoke = yield* Effect.promise(() =>
          handler(new Request(`https://api.peal.example/api/public/connect/${v1ConnectToken}`)),
        );
        expect(publicV1ConnectAfterRevoke.status).toBe(404);

        // 4. /api/workspaces/:workspaceId/{review-batches,connect-links} persist visitor token exactly ONCE (no double-write)
        const routePostRes = yield* postV1(handler, {
          command: "CreatePost",
          input: {
            idempotencyKey: "idem_route_1",
            parts: [{ mediaIds: [], text: "Shared through the app route" }],
            postId: "post_route_1",
            targets: [
              { platform: "linkedin", socialAccountId: "sa_li_route", targetId: "tgt_route_1" },
            ],
            workspaceId: wsId,
          },
          token: "owner_token",
        });
        expect(routePostRes.status).toBe(200);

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

  it.live(
    "blocks cross-workspace API key revocation via IssueApiKey + RevokeApiKey replay (R1-F3)",
    () =>
      Effect.gen(function* () {
        const harness = makeFullDomainSyncHarness({ strictDomainSync: false });
        const { dispose, handler } = HttpRouter.toWebHandler(harness.routesLayer, {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));
        yield* Effect.promise(() => handler(new Request("https://api.peal.example/healthz")));

        const wsVictim = WorkspaceId.make("ws_victim_keys");
        const wsAttacker = WorkspaceId.make("ws_attacker_keys");
        const victimOwner = UserId.make("usr_victim_owner");
        const attackerOwner = UserId.make("usr_attacker_owner");

        const { auth, store } = harness.getCaptured();
        yield* auth.registerSession({
          secondFactor: true,
          token: "victim_person",
          userId: victimOwner,
        });
        yield* auth.registerSession({
          email: "victim@sync.example",
          role: "owner",
          secondFactor: true,
          token: "victim_owner",
          userId: victimOwner,
          workspaceId: wsVictim,
        });
        yield* auth.registerSession({
          secondFactor: true,
          token: "attacker_person",
          userId: attackerOwner,
        });
        yield* auth.registerSession({
          email: "attacker@sync.example",
          role: "owner",
          secondFactor: true,
          token: "attacker_owner",
          userId: attackerOwner,
          workspaceId: wsAttacker,
        });

        yield* createWorkspaceAs(
          harness,
          handler,
          "victim_person",
          { name: "Victim Workspace", ownerId: victimOwner, slug: "victim-keys" },
          wsVictim,
        );
        yield* createWorkspaceAs(
          harness,
          handler,
          "attacker_person",
          { name: "Attacker Workspace", ownerId: attackerOwner, slug: "attacker-keys" },
          wsAttacker,
        );

        const victimDigest = yield* sha256Hex("sk_test_synthetic_victim_secret");
        // Victim key created via EnterpriseRoutes (persisted directly in OperationalStore)
        yield* store.saveApiKey({
          createdAtIso: "2026-12-20T00:00:00.000Z",
          id: "key_shared_victim_id",
          lastUsedAtIso: null,
          name: "Victim Key",
          prefix: "sk_test_syn",
          revoked: false,
          role: "owner",
          scopes: ["workspace:read"],
          secretHash: victimDigest,
          userId: victimOwner,
          workspaceId: wsVictim,
        });

        // Attacker replays cross-workspace IssueApiKey + RevokeApiKey using victim's apiKeyId
        const attackerDigest = yield* sha256Hex("sk_test_synthetic_attacker_secret");
        const issueAttackRes = yield* postV1(handler, {
          command: "IssueApiKey",
          input: {
            apiKeyId: "key_shared_victim_id",
            digest: attackerDigest,
            label: "Attacker Collision",
            prefix: "sk_test_atk",
            scopes: ["workspace:read"],
            workspaceId: wsAttacker,
          },
          token: "attacker_owner",
        });
        expect(issueAttackRes.status).toBe(200);
        const revokeAttackRes = yield* postV1(handler, {
          command: "RevokeApiKey",
          input: {
            apiKeyId: "key_shared_victim_id",
            workspaceId: wsAttacker,
          },
          token: "attacker_owner",
        });
        expect(revokeAttackRes.status).toBe(200);

        // Victim's API key must remain active and resolvable
        const victimKey = yield* store.findApiKeyByHash(victimDigest);
        expect(victimKey).not.toBeNull();
        expect(victimKey?.workspaceId).toBe(wsVictim);
        expect(victimKey?.revoked).toBe(false);

        const victimAuthCtx = yield* store.resolveApiKeyAuthContext(victimDigest);
        expect(victimAuthCtx).not.toBeNull();
        expect(victimAuthCtx?.apiKey.id).toBe("key_shared_victim_id");
      }).pipe(Effect.scoped),
  );

  it.live(
    "completes DomainSync uninterruptibly when a client aborts mid-sync after domain commit (R1-F5)",
    () =>
      Effect.gen(function* () {
        const deleteStarted = yield* Deferred.make<void>();
        const slowDeleteStoreLayer: Layer.Layer<OperationalStore> = Layer.effect(
          OperationalStore,
          Effect.gen(function* () {
            const inner = yield* OperationalStore;

            return {
              ...inner,
              deleteMembership: (workspaceId, userId) =>
                Effect.gen(function* () {
                  yield* Deferred.succeed(deleteStarted, undefined).pipe(Effect.ignore);
                  yield* Effect.sleep("150 millis");
                  yield* inner.deleteMembership(workspaceId, userId);
                }),
            };
          }),
        ).pipe(Layer.provide(OperationalStoreMemory));

        const harness = makeFullDomainSyncHarness({
          storeLayer: slowDeleteStoreLayer,
          strictDomainSync: true,
        });
        const { dispose, handler } = HttpRouter.toWebHandler(harness.routesLayer, {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* createSyncWorkspace(harness, handler, "uninterruptible-sync");
        const { auth, store } = harness.getCaptured();
        yield* auth.registerSession({
          email: "member@sync.example",
          emailVerified: true,
          secondFactor: true,
          token: "member_person",
          userId: memberId,
        });
        expect(
          (yield* postV1(handler, {
            command: "InviteMember",
            input: {
              email: "member@sync.example",
              invitationId: "inv_unint_1",
              role: "editor",
              workspaceId: wsId,
            },
            token: "owner_token",
          })).status,
        ).toBe(200);
        expect(
          (yield* postV1(handler, {
            command: "AcceptInvitation",
            input: {
              email: "member@sync.example",
              invitationId: "inv_unint_1",
              userId: memberId,
              workspaceId: wsId,
            },
            token: "member_person",
          })).status,
        ).toBe(200);

        const membershipBefore = yield* store.getMembership(wsId, memberId);
        expect(membershipBefore).not.toBeNull();

        // Start RemoveMember via /rpc and interrupt the caller ~60ms into the 150ms deleteMembership write
        const rpcFiber = yield* Effect.forkChild(
          Effect.promise(() =>
            handler(
              new Request("https://api.peal.example/rpc", {
                body: `${JSON.stringify({
                  _tag: "Request",
                  headers: [],
                  id: "rpc_remove_unint",
                  payload: {
                    input: {
                      userId: memberId,
                      workspaceId: wsId,
                    },
                  },
                  tag: "RemoveMember",
                })}\n`,
                headers: {
                  authorization: "Bearer owner_token",
                  "content-type": "application/ndjson",
                },
                method: "POST",
              }),
            ),
          ),
        );

        yield* Deferred.await(deleteStarted);
        yield* Effect.sleep("60 millis");
        yield* Fiber.interrupt(rpcFiber);

        // Allow the uninterruptible server-side sync to finish writing
        yield* Effect.sleep("140 millis");
        const membershipAfter = yield* store.getMembership(wsId, memberId);
        expect(membershipAfter).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.live(
    "rejects foreign-workspace storageKey in ReserveMediaUpload/MarkMediaReady and blocks /api/media/view for poisoned rows (R1-F7)",
    () =>
      Effect.gen(function* () {
        let saveMediaAttempts = 0;
        const countingStoreLayer: Layer.Layer<OperationalStore> = Layer.effect(
          OperationalStore,
          Effect.gen(function* () {
            const inner = yield* OperationalStore;

            return {
              ...inner,
              saveMediaAsset: (record) => {
                saveMediaAttempts += 1;
                return inner.saveMediaAsset(record);
              },
            };
          }),
        ).pipe(Layer.provide(OperationalStoreMemory));

        const harness = makeFullDomainSyncHarness({
          config: {
            s3AccessKeyId: Option.some(Redacted.make("AKIA_TEST_SYNTHETIC_KEY")),
            s3Bucket: "peal-private-bucket",
            s3Endpoint: Option.some("https://s3.eu-central.example"),
            s3SecretAccessKey: Option.some(Redacted.make("secret_test_synthetic_s3")),
          },
          storeLayer: countingStoreLayer,
          strictDomainSync: true,
        });
        const { dispose, handler } = HttpRouter.toWebHandler(harness.fullRoutesLayer, {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));
        yield* Effect.promise(() => handler(new Request("https://api.peal.example/healthz")));

        const wsAttacker = WorkspaceId.make("ws_attacker");
        const attackerId = UserId.make("usr_attacker_media");
        const { auth, store } = harness.getCaptured();
        yield* auth.registerSession({
          secondFactor: true,
          token: "atk_media_person",
          userId: attackerId,
        });
        yield* auth.registerSession({
          email: "attacker@media.example",
          role: "owner",
          secondFactor: true,
          token: "atk_media_owner",
          userId: attackerId,
          workspaceId: wsAttacker,
        });

        yield* createWorkspaceAs(
          harness,
          handler,
          "atk_media_person",
          { name: "Attacker Media", ownerId: attackerId, slug: "attacker-media" },
          wsAttacker,
        );

        saveMediaAttempts = 0;
        const foreignReserveRes = yield* postV1(handler, {
          command: "ReserveMediaUpload",
          input: {
            byteSize: 2048,
            contentType: "image/png",
            fileName: "plan.png",
            mediaId: "med_poison_1",
            storageKey: "workspaces/ws_victim/media/med_secret/plan.png",
            workspaceId: wsAttacker,
          },
          token: "atk_media_owner",
        });
        expect(foreignReserveRes.status).toBe(403);
        expect(saveMediaAttempts).toBe(0);
        const poisonedAsset = yield* store.getMediaAsset(wsAttacker, "med_poison_1");
        expect(poisonedAsset).toBeNull();

        // Pre-existing poisoned row holding a foreign workspace objectKey must fail MarkMediaReady sync and return 404 on /api/media/view
        yield* store.saveMediaAsset({
          byteSize: 2048,
          contentType: "image/png",
          createdAtIso: "2026-12-20T00:00:00.000Z",
          fileName: "plan.png",
          mediaAssetId: "med_preexisting_poison",
          objectKey: "workspaces/ws_victim/media/med_secret/plan.png",
          publicUrl:
            "https://s3.eu-central.example/peal-private-bucket/workspaces/ws_victim/media/med_secret/plan.png",
          workspaceId: wsAttacker,
        });

        saveMediaAttempts = 0;
        const reserveRes = yield* postV1(handler, {
          command: "ReserveMediaUpload",
          input: {
            byteSize: 2048,
            contentType: "image/png",
            fileName: "plan.png",
            mediaId: "med_preexisting_poison",
            storageKey: `workspaces/${wsAttacker}/media/med_preexisting_poison/plan.png`,
            workspaceId: wsAttacker,
          },
          token: "atk_media_owner",
        });
        expect(reserveRes.status).toBe(500);

        const markReadyPoisonRes = yield* postV1(handler, {
          command: "MarkMediaReady",
          input: {
            byteSize: 4096,
            durationMs: null,
            height: 100,
            mediaId: "med_preexisting_poison",
            sha256: "abc123",
            width: 100,
            workspaceId: wsAttacker,
          },
          token: "atk_media_owner",
        });
        expect(markReadyPoisonRes.status).toBe(500);
        expect(saveMediaAttempts).toBe(0);

        const viewPoisonedRes = yield* Effect.promise(() =>
          handler(
            new Request(
              `https://api.peal.example/api/media/view/${wsAttacker}/med_preexisting_poison`,
              {
                headers: { authorization: "Bearer atk_media_owner" },
              },
            ),
          ),
        );
        expect(viewPoisonedRes.status).toBe(404);
      }).pipe(Effect.scoped),
  );

  it.live(
    "returns only referenced workspace media with presigned URLs on GET /api/public/review/:token and excludes unrelated or foreign-key assets (R4-N3)",
    () =>
      Effect.gen(function* () {
        const harness = makeFullDomainSyncHarness({
          checkPostMedia: false,
          config: {
            s3AccessKeyId: Option.some(Redacted.make("AKIA_TEST_SYNTHETIC_KEY")),
            s3Bucket: "peal-private-bucket",
            s3Endpoint: Option.some("https://s3.eu-central.example"),
            s3SecretAccessKey: Option.some(Redacted.make("secret_test_synthetic_s3")),
          },
          strictDomainSync: true,
        });
        const { dispose, handler } = HttpRouter.toWebHandler(harness.fullRoutesLayer, {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* createSyncWorkspace(harness, handler, "review-media-ws");
        const { store } = harness.getCaptured();

        // Save referenced media assets, an unrelated workspace asset, and a poisoned foreign-key asset
        yield* store.saveMediaAsset({
          byteSize: 4096,
          contentType: "image/png",
          createdAtIso: "2026-12-20T00:00:00.000Z",
          fileName: "hero.png",
          mediaAssetId: "med_rev_hero",
          objectKey: `workspaces/${wsId}/media/med_rev_hero/hero.png`,
          publicUrl: `https://s3.eu-central.example/peal-private-bucket/workspaces/${wsId}/media/med_rev_hero/hero.png`,
          workspaceId: wsId,
        });
        yield* store.saveMediaAsset({
          byteSize: 8192,
          contentType: "video/mp4",
          createdAtIso: "2026-12-20T00:00:00.000Z",
          fileName: "override-clip.mp4",
          mediaAssetId: "med_rev_override",
          objectKey: `workspaces/${wsId}/media/med_rev_override/override-clip.mp4`,
          publicUrl: `https://s3.eu-central.example/peal-private-bucket/workspaces/${wsId}/media/med_rev_override/override-clip.mp4`,
          workspaceId: wsId,
        });
        yield* store.saveMediaAsset({
          byteSize: 1024,
          contentType: "image/jpeg",
          createdAtIso: "2026-12-20T00:00:00.000Z",
          fileName: "private-unrelated.jpg",
          mediaAssetId: "med_rev_unrelated",
          objectKey: `workspaces/${wsId}/media/med_rev_unrelated/private-unrelated.jpg`,
          publicUrl: `https://s3.eu-central.example/peal-private-bucket/workspaces/${wsId}/media/med_rev_unrelated/private-unrelated.jpg`,
          workspaceId: wsId,
        });
        yield* store.saveMediaAsset({
          byteSize: 1024,
          contentType: "image/png",
          createdAtIso: "2026-12-20T00:00:00.000Z",
          fileName: "stolen.png",
          mediaAssetId: "med_rev_foreign",
          objectKey: "workspaces/ws_other_tenant/media/med_rev_foreign/stolen.png",
          publicUrl:
            "https://s3.eu-central.example/peal-private-bucket/workspaces/ws_other_tenant/media/med_rev_foreign/stolen.png",
          workspaceId: wsId,
        });

        expect(
          (yield* postV1(handler, {
            command: "CreatePost",
            input: {
              idempotencyKey: "idem_rev_media_1",
              parts: [
                {
                  altTextByMediaId: {
                    med_rev_hero: "Hero architecture diagram",
                  },
                  mediaIds: ["med_rev_hero", "med_rev_foreign"],
                  text: "Review post with media",
                },
              ],
              postId: "post_rev_media_1",
              targets: [
                {
                  overrideParts: [
                    {
                      altTextByMediaId: {
                        med_rev_override: "Override vertical clip",
                      },
                      mediaIds: ["med_rev_override"],
                      text: "Instagram override",
                    },
                  ],
                  platform: "instagram",
                  socialAccountId: "sa_ig_1",
                  targetId: "tgt_rev_ig_1",
                },
              ],
              workspaceId: wsId,
            },
            token: "owner_token",
          })).status,
        ).toBe(200);

        const batchRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/api/workspaces/${wsId}/review-batches`, {
              body: JSON.stringify({
                postIds: ["post_rev_media_1"],
                title: "Media Preview Batch",
              }),
              headers: {
                authorization: "Bearer owner_token",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(batchRes.status).toBe(201);
        const rawBatchBody = yield* Effect.promise(() => batchRes.json());
        const batchBody = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }))(
          rawBatchBody,
        );

        const reviewRes = yield* Effect.promise(() =>
          handler(new Request(`https://api.peal.example/api/public/review/${batchBody.token}`)),
        );
        expect(reviewRes.status).toBe(200);

        const ReviewMediaItemSchema = Schema.Struct({
          altText: Schema.optional(Schema.String),
          contentType: Schema.String,
          fileName: Schema.String,
          id: Schema.String,
          publicUrl: Schema.String,
          url: Schema.String,
        });
        const ReviewResponseSchema = Schema.Struct({
          media: Schema.Array(ReviewMediaItemSchema),
          posts: Schema.Array(
            Schema.Struct({
              media: Schema.Array(
                Schema.Struct({ altText: Schema.optional(Schema.String), id: Schema.String }),
              ),
              postId: Schema.String,
            }),
          ),
        });
        const rawReviewBody = yield* Effect.promise(() => reviewRes.json());
        const reviewBody = Schema.decodeUnknownSync(ReviewResponseSchema)(rawReviewBody);

        expect(reviewBody.media.map((item) => item.id)).toEqual([
          "med_rev_hero",
          "med_rev_override",
        ]);
        expect(reviewBody.posts[0]?.media.map((item) => item.id)).toEqual([
          "med_rev_hero",
          "med_rev_override",
        ]);
        expect(reviewBody.media[0]?.fileName).toBe("hero.png");
        expect(reviewBody.media[0]?.contentType).toBe("image/png");
        expect(reviewBody.media[0]?.altText).toBe("Hero architecture diagram");
        expect(reviewBody.media[0]?.url).toContain("med_rev_hero");
        expect(reviewBody.media[0]?.publicUrl).toBe(reviewBody.media[0]?.url);
        expect(reviewBody.media[1]?.altText).toBe("Override vertical clip");

        const serialized = JSON.stringify(reviewBody);
        expect(serialized).not.toContain("med_rev_unrelated");
        expect(serialized).not.toContain("private-unrelated.jpg");
        expect(serialized).not.toContain("med_rev_foreign");
        expect(serialized).not.toContain("stolen.png");
      }).pipe(Effect.scoped),
  );

  it.live(
    "sanitizes local (non-S3) presign objectKey for special characters while preserving display fileName through ReserveMediaUpload and MarkMediaReady",
    () =>
      Effect.gen(function* () {
        const harness = makeFullDomainSyncHarness({
          strictDomainSync: true,
        });
        const { dispose, handler } = HttpRouter.toWebHandler(harness.fullRoutesLayer, {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* createSyncWorkspace(harness, handler, "local-presign-sanitize-ws");
        const { store } = harness.getCaptured();

        const rawFilename = "Promo 50% #1?.png";
        const presignRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/api/media/presign", {
              body: JSON.stringify({
                byteSize: 12,
                filename: rawFilename,
                mimeType: "image/png",
                workspaceId: wsId,
              }),
              headers: {
                authorization: "Bearer owner_token",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(presignRes.status).toBe(200);

        const rawPresigned = yield* Effect.promise(() => presignRes.json());
        const presigned = Schema.decodeUnknownSync(
          Schema.Struct({
            bucket: Schema.String,
            mediaAssetId: Schema.String,
            objectKey: Schema.String,
            uploadUrl: Schema.String,
          }),
        )(rawPresigned);
        const mediaId = presigned.mediaAssetId;

        expect(presigned.bucket).toBe("peal-local-media");
        expect(presigned.objectKey).toBe(
          `workspaces/${wsId}/media/${mediaId}/${sanitizeFilename(rawFilename)}`,
        );
        expect(isSafeMediaObjectKey(presigned.objectKey, wsId)).toBe(true);
        expect(presigned.objectKey).not.toContain("%");
        expect(presigned.objectKey).not.toContain("#");
        expect(presigned.objectKey).not.toContain("?");

        const reserveRes = yield* postV1(handler, {
          command: "ReserveMediaUpload",
          input: {
            byteSize: 12,
            contentType: "image/png",
            fileName: rawFilename,
            mediaId,
            storageKey: presigned.objectKey,
            workspaceId: wsId,
          },
          token: "owner_token",
        });
        expect(reserveRes.status).toBe(200);

        const markReadyRes = yield* postV1(handler, {
          command: "MarkMediaReady",
          input: {
            byteSize: 12,
            durationMs: null,
            height: 10,
            mediaId,
            sha256: "deadbeef1234",
            width: 10,
            workspaceId: wsId,
          },
          token: "owner_token",
        });
        expect(markReadyRes.status).toBe(200);

        const stored = yield* store.getMediaAsset(wsId, mediaId);
        expect(stored).not.toBeNull();
        expect(stored?.fileName).toBe(rawFilename);
        expect(stored?.objectKey).toBe(presigned.objectKey);
      }).pipe(Effect.scoped),
  );

  it.live(
    "includes each post's timeZone (or null when unscheduled) on GET /api/public/review/:token",
    () =>
      Effect.gen(function* () {
        const harness = makeFullDomainSyncHarness({
          strictDomainSync: true,
        });
        const { dispose, handler } = HttpRouter.toWebHandler(harness.fullRoutesLayer, {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* createSyncWorkspace(harness, handler, "review-timezone-ws");

        expect(
          (yield* postV1(handler, {
            command: "CreatePost",
            input: {
              idempotencyKey: "idem_rev_tz_1",
              parts: [{ mediaIds: [], text: "Scheduled in New York" }],
              postId: "post_rev_tz_1",
              targets: [
                {
                  platform: "linkedin",
                  socialAccountId: "sa_li_tz_1",
                  targetId: "tgt_rev_tz_1",
                },
              ],
              workspaceId: wsId,
            },
            token: "owner_token",
          })).status,
        ).toBe(200);
        expect(
          (yield* postV1(handler, {
            command: "SchedulePost",
            input: {
              postId: "post_rev_tz_1",
              scheduledAt: "2026-12-24T20:00:00.000Z",
              timeZone: "America/New_York",
              workspaceId: wsId,
            },
            token: "owner_token",
          })).status,
        ).toBe(200);

        expect(
          (yield* postV1(handler, {
            command: "CreatePost",
            input: {
              idempotencyKey: "idem_rev_tz_2",
              parts: [{ mediaIds: [], text: "Unscheduled draft post" }],
              postId: "post_rev_tz_2",
              targets: [
                {
                  platform: "linkedin",
                  socialAccountId: "sa_li_tz_1",
                  targetId: "tgt_rev_tz_2",
                },
              ],
              workspaceId: wsId,
            },
            token: "owner_token",
          })).status,
        ).toBe(200);

        const batchRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/api/workspaces/${wsId}/review-batches`, {
              body: JSON.stringify({
                postIds: ["post_rev_tz_1", "post_rev_tz_2"],
                title: "Timezone Review Batch",
              }),
              headers: {
                authorization: "Bearer owner_token",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(batchRes.status).toBe(201);
        const rawBatchBody = yield* Effect.promise(() => batchRes.json());
        const batchBody = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }))(
          rawBatchBody,
        );

        const reviewRes = yield* Effect.promise(() =>
          handler(new Request(`https://api.peal.example/api/public/review/${batchBody.token}`)),
        );
        expect(reviewRes.status).toBe(200);
        const rawReviewBody = yield* Effect.promise(() => reviewRes.json());
        const reviewBody = Schema.decodeUnknownSync(
          Schema.Struct({
            posts: Schema.Array(
              Schema.Struct({
                postId: Schema.String,
                scheduledAt: Schema.NullOr(Schema.String),
                timeZone: Schema.NullOr(Schema.String),
              }),
            ),
          }),
        )(rawReviewBody);

        expect(reviewBody.posts[0]?.postId).toBe("post_rev_tz_1");
        expect(reviewBody.posts[0]?.timeZone).toBe("America/New_York");
        expect(reviewBody.posts[1]?.postId).toBe("post_rev_tz_2");
        expect(reviewBody.posts[1]?.timeZone).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.live(
    "includes post title on GET /api/public/review/:token when set and omits the title key when missing or cleared",
    () =>
      Effect.gen(function* () {
        const harness = makeFullDomainSyncHarness({
          strictDomainSync: true,
        });
        const { dispose, handler } = HttpRouter.toWebHandler(harness.fullRoutesLayer, {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* createSyncWorkspace(harness, handler, "review-title-ws");

        expect(
          (yield* postV1(handler, {
            command: "CreatePost",
            input: {
              idempotencyKey: "idem_rev_title_set",
              parts: [{ mediaIds: [], text: "Post with explicit title" }],
              postId: "post_rev_title_set",
              targets: [
                {
                  platform: "linkedin",
                  socialAccountId: "sa_li_title_1",
                  targetId: "tgt_rev_title_1",
                },
              ],
              title: "  Q4 Launch Brief  ",
              workspaceId: wsId,
            },
            token: "owner_token",
          })).status,
        ).toBe(200);

        expect(
          (yield* postV1(handler, {
            command: "CreatePost",
            input: {
              idempotencyKey: "idem_rev_title_missing",
              parts: [{ mediaIds: [], text: "Post without title" }],
              postId: "post_rev_title_missing",
              targets: [
                {
                  platform: "linkedin",
                  socialAccountId: "sa_li_title_1",
                  targetId: "tgt_rev_title_2",
                },
              ],
              workspaceId: wsId,
            },
            token: "owner_token",
          })).status,
        ).toBe(200);

        expect(
          (yield* postV1(handler, {
            command: "CreatePost",
            input: {
              idempotencyKey: "idem_rev_title_cleared",
              parts: [{ mediaIds: [], text: "Post whose title gets cleared" }],
              postId: "post_rev_title_cleared",
              targets: [
                {
                  platform: "linkedin",
                  socialAccountId: "sa_li_title_1",
                  targetId: "tgt_rev_title_3",
                },
              ],
              title: "Temporary draft title",
              workspaceId: wsId,
            },
            token: "owner_token",
          })).status,
        ).toBe(200);

        expect(
          (yield* postV1(handler, {
            command: "UpdatePost",
            input: {
              parts: [{ mediaIds: [], text: "Post whose title gets cleared" }],
              postId: "post_rev_title_cleared",
              targets: [
                {
                  platform: "linkedin",
                  socialAccountId: "sa_li_title_1",
                  targetId: "tgt_rev_title_3",
                },
              ],
              title: "   ",
              workspaceId: wsId,
            },
            token: "owner_token",
          })).status,
        ).toBe(200);

        const batchRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/api/workspaces/${wsId}/review-batches`, {
              body: JSON.stringify({
                postIds: ["post_rev_title_set", "post_rev_title_missing", "post_rev_title_cleared"],
                title: "Title Review Batch",
              }),
              headers: {
                authorization: "Bearer owner_token",
                "content-type": "application/json",
              },
              method: "POST",
            }),
          ),
        );
        expect(batchRes.status).toBe(201);
        const rawBatchBody = yield* Effect.promise(() => batchRes.json());
        const batchBody = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }))(
          rawBatchBody,
        );

        const reviewRes = yield* Effect.promise(() =>
          handler(new Request(`https://api.peal.example/api/public/review/${batchBody.token}`)),
        );
        expect(reviewRes.status).toBe(200);
        const rawReviewBody = yield* Effect.promise(() => reviewRes.json());
        const reviewBody = Schema.decodeUnknownSync(
          Schema.Struct({
            posts: Schema.Array(
              Schema.Struct({
                postId: Schema.String,
                title: Schema.optionalKey(Schema.String),
              }),
            ),
          }),
        )(rawReviewBody);

        const setPost = reviewBody.posts.find((post) => post.postId === "post_rev_title_set");
        const missingPost = reviewBody.posts.find(
          (post) => post.postId === "post_rev_title_missing",
        );
        const clearedPost = reviewBody.posts.find(
          (post) => post.postId === "post_rev_title_cleared",
        );

        expect(setPost?.title).toBe("Q4 Launch Brief");
        expect(missingPost).toBeDefined();
        if (missingPost !== undefined) {
          expect(Object.hasOwn(missingPost, "title")).toBe(false);
        }
        expect(clearedPost).toBeDefined();
        if (clearedPost !== undefined) {
          expect(Object.hasOwn(clearedPost, "title")).toBe(false);
        }
      }).pipe(Effect.scoped),
  );

  it.live(
    "serves WorkspaceWebhooks and WorkspaceQueueSlots without leaking webhook signing secrets on /rpc WorkspaceWebhooks.events",
    () =>
      Effect.gen(function* () {
        const harness = makeFullDomainSyncHarness({
          strictDomainSync: true,
        });
        const { dispose, handler } = HttpRouter.toWebHandler(harness.fullRoutesLayer, {
          disableLogger: true,
        });
        yield* Effect.addFinalizer(() => Effect.promise(dispose));

        yield* createSyncWorkspace(harness, handler, "webhooks-rpc-guard-ws");

        const secret = "whsec_synthetic_rpc_never_leak_0123456789";
        const registerRes = yield* postV1(handler, {
          command: "RegisterWebhookEndpoint",
          input: {
            endpointId: "wh_rpc_guard_1",
            events: ["post.published", "post.failed"],
            secret,
            url: "https://hooks.rpc-guard.example/peal",
            workspaceId: wsId,
          },
          token: "owner_token",
        });
        expect(registerRes.status).toBe(200);

        const changeSlotsRes = yield* Effect.promise(() =>
          handler(
            new Request("https://api.peal.example/rpc", {
              body: `${JSON.stringify({
                _tag: "Request",
                headers: [],
                id: "rpc_slots_1",
                payload: {
                  input: {
                    add: [{ dayOfWeek: 1, time: { hour: 9, minute: 5 } }],
                    remove: [],
                    timeZone: "Europe/Paris",
                    workspaceId: wsId,
                  },
                  options: { consistency: "strong" },
                },
                tag: "ChangeQueueSlots",
              })}\n`,
              headers: {
                authorization: "Bearer owner_token",
                "content-type": "application/ndjson",
              },
              method: "POST",
            }),
          ),
        );
        expect(changeSlotsRes.status).toBe(200);

        // `/rpc` does not serve `WorkspaceWebhooks.events`, not even to an owner.
        const eventsRes = yield* Effect.promise((signal) =>
          handler(
            new Request("https://api.peal.example/rpc", {
              body: `${JSON.stringify({
                _tag: "Request",
                headers: [],
                id: "rpc_wh_events_1",
                payload: { key: wsId },
                tag: "WorkspaceWebhooks.events",
              })}\n`,
              headers: {
                authorization: "Bearer owner_token",
                "content-type": "application/ndjson",
              },
              method: "POST",
              signal,
            }),
          ),
        );
        expect(eventsRes.status).toBe(404);
        const eventsText = yield* Effect.promise(() => eventsRes.text());
        expect(eventsText).not.toContain("wh_rpc_guard_1");

        // The server's own in-process read still works, and carries no secret either.
        const inProcessEvents = yield* harness
          .getCaptured()
          .peal.WorkspaceWebhooks.events(wsId, {
            headers: { authorization: "Bearer owner_token" },
          })
          .pipe(
            Stream.takeUntil((entry) => "_tag" in entry && entry._tag === "CaughtUp"),
            Stream.runCollect,
          );
        const inProcessText = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))(
          inProcessEvents,
        );
        expect(inProcessEvents.length).toBeGreaterThan(0);
        expect(inProcessText).not.toContain("whsec_");
        expect(inProcessText).not.toContain(secret);

        // Confirm HTTP `GET /v1/WorkspaceWebhooks/{wsId}` returns the endpoint with no secret
        let webhooksPayload = "";
        for (let attempt = 0; attempt < 25; attempt += 1) {
          const whGetRes = yield* Effect.promise(() =>
            handler(
              new Request(`https://api.peal.example/v1/WorkspaceWebhooks/${wsId}`, {
                headers: { authorization: "Bearer owner_token" },
              }),
            ),
          );
          expect(whGetRes.status).toBe(200);
          webhooksPayload = yield* Effect.promise(() => whGetRes.text());
          if (webhooksPayload.includes("wh_rpc_guard_1")) {
            break;
          }
          yield* Effect.sleep("20 millis");
        }
        expect(webhooksPayload).toContain("https://hooks.rpc-guard.example/peal");
        expect(webhooksPayload).not.toContain("whsec_");
        expect(webhooksPayload).not.toContain(secret);

        // Confirm HTTP `GET /v1/WorkspaceQueueSlots/{wsId}` returns the slot
        const slotsGetRes = yield* Effect.promise(() =>
          handler(
            new Request(`https://api.peal.example/v1/WorkspaceQueueSlots/${wsId}`, {
              headers: { authorization: "Bearer owner_token" },
            }),
          ),
        );
        expect(slotsGetRes.status).toBe(200);
        const slotsPayload = yield* Effect.promise(() => slotsGetRes.text());
        expect(slotsPayload).toContain('"hour":9');
        expect(slotsPayload).toContain('"minute":5');
        expect(slotsPayload).toContain("Europe/Paris");
      }).pipe(Effect.scoped),
  );

  it.live(
    "preserves bound PublicHttp across partial bindDomainSyncServices calls and omits it safely when unbound",
    () =>
      Effect.gen(function* () {
        const revokeUrls: string[] = [];
        const fakeHttp = PublicHttpFake((request) => {
          revokeUrls.push(request.url);
          return { body: JSON.stringify({ code: 0, message: "OK" }), status: 200 };
        });
        const harness = makeFullDomainSyncHarness({
          config: {
            tiktokAdsAppId: Option.some("tt_sync_app"),
            tiktokAdsAppSecret: Option.some(Redacted.make("tt_sync_secret")),
          },
          strictDomainSync: true,
        });
        const fullLayer = Layer.mergeAll(harness.runtimeLayer, fakeHttp);

        const context = yield* Layer.build(fullLayer);
        const services = yield* Effect.gen(function* () {
          return {
            auth: yield* AuthService,
            cfgValues: yield* ServerConfig,
            committed: yield* CommittedDomain,
            peal: yield* PealApi.Client,
            publicHttp: yield* PublicHttp,
            store: yield* OperationalStore,
            vault: yield* TokenVault,
          };
        }).pipe(Effect.provide(context));

        const { auth, cfgValues, committed, peal, publicHttp, store, vault } = services;
        const commitDisconnected = (adAccountId: AdAccountId) =>
          Effect.gen(function* () {
            const headers = yield* auth.internalSystemHeaders("test");
            yield* peal.ConnectAdAccount(
              new ConnectAdAccount({
                adAccountId,
                defaultAttributionWindow: "7d_click",
                displayName: "TikTok Ads",
                externalAccountId: "adv_sync",
                network: "tiktok",
                vaultRef: "vault_tt",
                workspaceId: wsId,
              }),
              { headers },
            );
            yield* peal.DisconnectAdAccount(
              new DisconnectAdAccount({ adAccountId, workspaceId: wsId }),
              { headers },
            );
            // The runtime's own sync ran for these; forget how far it got, so the sessions below
            // apply the disconnection themselves.
            yield* store.deleteWorkspaceData(wsId);
          });
        const systemActor = { _tag: "System" as const, name: "test" };
        const sessionA: Session["Service"] = (effect) =>
          Effect.provideService(effect, CurrentActor, systemActor);
        const sessionB: Session["Service"] = (effect) =>
          Effect.provideService(effect, CurrentActor, systemActor);

        // Session A: bind publicHttp first, then bind peal without publicHttp -> publicHttp MUST remain bound.
        bindDomainSyncServices(sessionA, {
          committed,
          config: cfgValues,
          publicHttp,
          store,
          vault,
        });
        bindDomainSyncServices(sessionA, { peal });

        const accBound = AdAccountId.make("ad_tiktok_sync_bound");
        yield* commitDisconnected(accBound);
        revokeUrls.length = 0;
        yield* vault.storeAdCredential({
          accountRefId: accBound,
          credentials: {
            accessToken: Redacted.make("tt_tok_sync_bound"),
            currency: "USD",
            externalAccountId: "adv_sync_bound",
          },
          expiresAtMs: null,
          network: "tiktok",
          refreshToken: null,
          workspaceId: wsId,
        });

        const slotA: DomainSyncErrorSlot = {};
        yield* runSessionDomainSync({
          actor: systemActor,
          commandName: "DisconnectAdAccount",
          headers: Headers.empty,
          payload: {
            input: new DisconnectAdAccount({ adAccountId: accBound, workspaceId: wsId }),
          },
          result: { commits: [], stream: `AdAccount:${accBound}`, version: 1 },
          session: sessionA,
        }).pipe(
          Effect.provideService(AuthService, auth),
          Effect.provideService(RequestDomainSyncSlot, slotA),
        );
        expect(slotA.error).toBeUndefined();
        expect(revokeUrls).toEqual([
          "https://business-api.tiktok.com/open_api/v1.3/oauth2/revoke_token/",
        ]);

        // Session B: never bind publicHttp -> disconnect deletes credential without defecting or revoking.
        bindDomainSyncServices(sessionB, {
          committed,
          config: cfgValues,
          peal,
          store,
          vault,
        });
        const accUnbound = AdAccountId.make("ad_tiktok_sync_unbound");
        yield* commitDisconnected(accUnbound);
        yield* vault.storeAdCredential({
          accountRefId: accUnbound,
          credentials: {
            accessToken: Redacted.make("tt_tok_sync_unbound"),
            currency: "USD",
            externalAccountId: "adv_sync_unbound",
          },
          expiresAtMs: null,
          network: "tiktok",
          refreshToken: null,
          workspaceId: wsId,
        });

        const slotB: DomainSyncErrorSlot = {};
        yield* runSessionDomainSync({
          actor: systemActor,
          commandName: "DisconnectAdAccount",
          headers: Headers.empty,
          payload: {
            input: new DisconnectAdAccount({ adAccountId: accUnbound, workspaceId: wsId }),
          },
          result: { commits: [], stream: `AdAccount:${accUnbound}`, version: 1 },
          session: sessionB,
        }).pipe(
          Effect.provideService(AuthService, auth),
          Effect.provideService(RequestDomainSyncSlot, slotB),
        );
        expect(slotB.error).toBeUndefined();
        expect(revokeUrls).toHaveLength(1);
        const maybeUnboundCredential = yield* vault
          .getAdCredential(accUnbound, { workspaceId: wsId })
          .pipe(Effect.option);
        expect(Option.isNone(maybeUnboundCredential)).toBe(true);
      }).pipe(Effect.scoped),
  );
});
