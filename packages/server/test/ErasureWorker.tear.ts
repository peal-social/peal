import { EffectHostScheduler } from "@anomaly/tear/host/effect";
import type { Choice } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import { PgClient } from "@effect/sql-pg";
import { ErasureDeliveryFailed, ErasureNotifier } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Cookies from "effect/http/Cookies";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as UrlParams from "effect/http/UrlParams";
import * as Inspectable from "effect/Inspectable";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import { pipeArguments } from "effect/Pipeable";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import {
  EnterpriseAuthError,
  PealBetterAuth,
  PealBetterAuthLive,
  USER_CLEANUP_JOB_WORKSPACE_ID,
} from "../src/auth/EnterpriseAuth.ts";
import type { PealBetterAuthShape } from "../src/auth/EnterpriseAuth.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape, ScheduledJobRecord } from "../src/db/OperationalStore.ts";
import {
  OperationalStore,
  OperationalStoreError,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import type { WriterFence } from "../src/db/WriterFence.ts";
import { MailerMemory } from "../src/mail/Mailer.ts";
import { MediaStorage, MediaStorageError } from "../src/media/MediaStorage.ts";
import { PublicHttp } from "../src/outbound/PublicHttp.ts";
import { domainObjectBelongsToWorkspace } from "../src/runtime/DomainObjectOwnership.ts";
import { PostHogService, PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import {
  ErasureCascadeLive,
  runErasureOnce,
  runUserCleanupOnce,
} from "../src/workers/ErasureWorker.ts";
import { WriterFenceOpen } from "./support/postgres-writer.ts";

const TARGET_WS = WorkspaceId.make("ws_1");
const SIBLING_WS = WorkspaceId.make("ws_10");
const OWNER_USER = UserId.make("usr_owner");
const MEMBER_USER = UserId.make("usr_member");
const CLEANUP_USER = UserId.make("usr_cleanup");
const KEEP_USER = UserId.make("usr_keep");
const ERASURE_JOB_ID = `erase:${TARGET_WS}`;
const USER_CLEANUP_JOB_ID = `user_cleanup_${CLEANUP_USER}`;
const PLANTED_BUG = "non-atomic-job-claim";
const INITIAL_CLOCK_MS = 1_700_000_000_000;
const LEASE_EXPIRY_ADVANCE_MS = 305_000;
const RETRY_BACKOFF_ADVANCE_MS = 125_000;

type FaultTarget = "media" | "auth" | "sql" | "posthog" | "userCleanup" | "crashAfterClaim";

type Act =
  | { readonly op: "triggerPurge"; readonly worker: string }
  | { readonly maxAttempts: number; readonly op: "enqueueErasure" }
  | { readonly op: "tickErasure"; readonly worker: string }
  | { readonly op: "tickUserCleanup"; readonly worker: string }
  | { readonly deltaMs: number; readonly op: "advanceClock" }
  | { readonly enabled: boolean; readonly op: "setFault"; readonly target: FaultTarget }
  | { readonly op: "recoverAllFaults" }
  | { readonly op: "raceInFlightAsset"; readonly seq: number }
  | { readonly op: "raceInFlightMember"; readonly seq: number }
  | { readonly op: "raceInFlightOAuthApp"; readonly seq: number }
  | { readonly op: "raceInFlightPublishJob"; readonly seq: number };

const ReplySchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("purge"),
    purged: Schema.Boolean,
    worker: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal("enqueued") }),
  Schema.Struct({
    crashed: Schema.Boolean,
    erasedWorkspaces: Schema.Int,
    failedErasures: Schema.Int,
    kind: Schema.Literal("erasureTick"),
    purgedTablesTotal: Schema.Int,
    worker: Schema.String,
  }),
  Schema.Struct({
    cleanedUsers: Schema.Int,
    failedCleanups: Schema.Int,
    kind: Schema.Literal("userCleanupTick"),
    worker: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal("clock"), nowMs: Schema.Finite }),
  Schema.Struct({ kind: Schema.Literal("faultUpdated") }),
  Schema.Struct({
    created: Schema.Boolean,
    id: Schema.String,
    kind: Schema.Literal("raced"),
    resource: Schema.Literals(["asset", "member", "oauthApp", "publishJob"]),
  }),
]);

interface JobSnap {
  readonly attempts: number;
  readonly lastError: string | null;
  readonly maxAttempts: number;
  readonly runAtMs: number;
  readonly status: string;
}

interface ContinuationJobSnap {
  readonly attempts: number;
  readonly id: string;
  readonly status: string;
}

interface ErasureSnap {
  readonly activeContinuationJobs: readonly ContinuationJobSnap[];
  readonly activeFaults: {
    readonly auth: boolean;
    readonly crashAfterClaim: boolean;
    readonly media: boolean;
    readonly posthog: boolean;
    readonly sql: boolean;
    readonly userCleanup: boolean;
  };
  readonly cleanupUserKeyRevoked: boolean;
  readonly cleanupUserMemberships: readonly string[];
  readonly erasureJob: JobSnap | null;
  readonly nowMs: number;
  readonly posthogErasures: readonly string[];
  readonly siblingAuditCount: number;
  readonly siblingBillingSub: string | null;
  readonly siblingDomainKeys: readonly string[];
  readonly siblingKeepKeyRevoked: boolean;
  readonly siblingMediaAssetPresent: boolean;
  readonly siblingMembers: readonly string[];
  readonly siblingOAuthApps: readonly string[];
  readonly siblingOAuthClients: readonly string[];
  readonly siblingPublishJobPresent: boolean;
  readonly siblingS3Keys: readonly string[];
  readonly siblingSsoProviders: readonly string[];
  readonly siblingStripeCanceled: boolean;
  readonly siblingStripeDetached: boolean;
  readonly siblingTokens: readonly string[];
  readonly targetApiKeys: readonly string[];
  readonly targetAuditCount: number;
  readonly targetBillingSub: string | null;
  readonly targetByoXPresent: boolean;
  readonly targetDevLogCount: number;
  readonly targetDomainNonTombstoneKeys: readonly string[];
  readonly targetDomainTombstonePresent: boolean;
  readonly targetMediaAssetIds: readonly string[];
  readonly targetMembers: readonly string[];
  readonly targetOAuthApps: readonly string[];
  readonly targetOAuthClients: readonly string[];
  readonly targetPublishJobIds: readonly string[];
  readonly targetS3Keys: readonly string[];
  readonly targetSamlPresent: boolean;
  readonly targetScimPresent: boolean;
  readonly targetSsoProviders: readonly string[];
  readonly targetStripeCanceled: boolean;
  readonly targetStripeDetached: boolean;
  readonly targetTokens: readonly string[];
  readonly targetVisitorTokenPresent: boolean;
  readonly targetWebhookCount: number;
  readonly userCleanupJob: JobSnap | null;
}

interface State {
  erasureEnqueueCount: number;
  erasureSucceededEver: boolean;
  erasureTickSuccessCount: number;
  lastStep: number;
  nextRaceSeq: number;
  purgeFailureCount: number;
  readonly racedAssets: Record<string, string>;
  readonly racedMembers: string[];
  readonly racedOAuthClients: Record<string, string>;
  roundErasureTickFails: number;
  roundErasureTickSuccesses: number;
  userCleanupReportedCount: number;
}

interface FaultFlags {
  auth: boolean;
  crashAfterClaim: boolean;
  media: boolean;
  posthog: boolean;
  sql: boolean;
  userCleanup: boolean;
}

interface ExternalBoundaries {
  readonly authClientsByWorkspace: Map<string, Set<string>>;
  readonly authSsoByWorkspace: Map<string, Set<string>>;
  readonly domainRows: Map<string, Map<string, string>>;
  readonly faults: FaultFlags;
  readonly knownTargetErasureJobIds: Set<string>;
  readonly s3KeysByWorkspace: Map<string, Set<string>>;
  readonly stripeCanceledSubs: Set<string>;
  readonly stripeDetachedPms: Set<string>;
}

type AppServices = Layer.Success<ReturnType<typeof makeBoundaryLayers>>;

interface ErasureApp {
  readonly boundaries: ExternalBoundaries;
  readonly knownTargetAssetIds: Set<string>;
  readonly knownTargetPublishJobIds: Set<string>;
  readonly knownTargetTokenIds: Set<string>;
  readonly runtime: ManagedRuntime.ManagedRuntime<AppServices, never>;
  readonly sched: EffectHostScheduler;
  readonly services: Context.Context<AppServices>;
}

let cachedTemplateAuth: PealBetterAuthShape | null = null;

const getTemplateAuth = async (): Promise<PealBetterAuthShape> => {
  if (cachedTemplateAuth !== null) {
    return cachedTemplateAuth;
  }

  const baseInfra = Layer.mergeAll(ServerConfigTest(), OperationalStoreMemory, MailerMemory);
  const authLayer = PealBetterAuthLive.pipe(Layer.provide(baseInfra));
  const templateRuntime = ManagedRuntime.make(authLayer);
  try {
    cachedTemplateAuth = await templateRuntime.runPromise(
      Effect.gen(function* () {
        const auth = yield* PealBetterAuth;

        return auth;
      }),
    );
  } finally {
    await templateRuntime.dispose();
  }

  // Warm module-level Schema / distilled Stripe codec caches once per process so
  // trial #1 and replay #2 execute identical Effect op counts under EffectHostScheduler.
  const warmupBoundaries = makeInitialBoundaries();
  const warmupRuntime = ManagedRuntime.make(
    makeBoundaryLayers(warmupBoundaries, cachedTemplateAuth, undefined),
  );
  try {
    await warmupRuntime.runPromise(
      Effect.gen(function* () {
        yield* seedWorkspaces;
        const notifier = yield* ErasureNotifier;
        yield* notifier
          .purgeWorkspace({ erasedBy: OWNER_USER, workspaceId: TARGET_WS })
          .pipe(Effect.ignore);
      }),
    );
  } finally {
    await warmupRuntime.dispose();
  }

  return cachedTemplateAuth;
};

const makeSqlConnectionError = (message: string): SqlError.SqlError =>
  new SqlError.SqlError({
    reason: new SqlError.ConnectionError({ cause: new Error(message), message }),
  });

type FakeSqlParams = Parameters<Connection["execute"]>[1];

const readSqlStringParam = (params: FakeSqlParams, index: number): string =>
  Option.getOrElse(Schema.decodeUnknownOption(Schema.String)(params[index]), () => "");

const makeFakeDomainSqlLayer = (
  boundaries: ExternalBoundaries,
): Layer.Layer<SqlClient.SqlClient | WriterFence> => {
  const execute = (
    sqlText: string,
    params: FakeSqlParams = [],
  ): Effect.Effect<readonly Readonly<Record<string, boolean | string>>[], SqlError.SqlError> =>
    Effect.gen(function* () {
      const normalized = sqlText.replace(/\s+/gu, " ").trim().toUpperCase();
      if (normalized.includes("DELETE FROM ALCHEMY_DOMAIN_OBJECTS")) {
        yield* Effect.yieldNow;
        if (boundaries.faults.sql) {
          return yield* makeSqlConnectionError("Simulated DELETE FROM alchemy_domain_objects 503");
        }

        const workspaceId = readSqlStringParam(params, 0).split("/")[1] ?? "";
        for (const [obj, kv] of boundaries.domainRows) {
          const matches = domainObjectBelongsToWorkspace(obj, kv, workspaceId);
          if (!matches) {
            continue;
          }
          for (const key of globalThis.Array.from(kv.keys())) {
            const value = kv.get(key) ?? "";
            if (!(key === "meta" && value.includes('"_tag":"Erased"'))) {
              kv.delete(key);
            }
          }
        }

        return [];
      }

      return [];
    });

  const unsupported = Effect.fail(makeSqlConnectionError("Unsupported fake SQL op"));
  const connection: Connection = {
    execute: (query, params) => execute(query, params),
    executeRaw: (query, params) => execute(query, params),
    executeStream: () => Stream.fail(makeSqlConnectionError("Streaming unsupported")),
    executeUnprepared: (query, params) => execute(query, params),
    executeValues: () => unsupported,
    executeValuesUnprepared: () => unsupported,
  };

  return Layer.effect(
    SqlClient.SqlClient,
    SqlClient.make({
      acquirer: Effect.succeed(connection),
      compiler: PgClient.makeCompiler(),
      driver: "pg",
      spanAttributes: [],
    }).pipe(Effect.provide(Reactivity.layer)),
  ).pipe(Layer.merge(WriterFenceOpen));
};

const TARGET_WORKSPACE_OBJECT = `Peal.WorkspaceAggregate/${TARGET_WS}`;
const TARGET_POST_OBJECT = "Peal.PostAggregate/post_1";
const SIBLING_WORKSPACE_OBJECT = `Peal.WorkspaceAggregate/${SIBLING_WS}`;
// The sibling's post has the target workspace's id as its own id.
const SIBLING_POST_OBJECT = `Peal.PostAggregate/${TARGET_WS}`;

const makeInitialBoundaries = (): ExternalBoundaries => {
  const domainRows = new Map<string, Map<string, string>>();
  domainRows.set(
    TARGET_WORKSPACE_OBJECT,
    new Map([
      ["meta", JSON.stringify({ state: { _tag: "Erased" } })],
      ["events/1", JSON.stringify({ email: "owner@ws1.example", workspaceId: TARGET_WS })],
    ]),
  );
  domainRows.set(
    TARGET_POST_OBJECT,
    new Map([
      ["meta", JSON.stringify({ state: { body: "secret launch", workspaceId: TARGET_WS } })],
    ]),
  );
  domainRows.set(
    SIBLING_WORKSPACE_OBJECT,
    new Map([
      ["meta", JSON.stringify({ state: { _tag: "Active", workspaceId: SIBLING_WS } })],
      ["events/1", JSON.stringify({ email: "keep@ws10.example", workspaceId: SIBLING_WS })],
    ]),
  );
  domainRows.set(
    SIBLING_POST_OBJECT,
    new Map([["meta", JSON.stringify({ state: { body: "keep post", workspaceId: SIBLING_WS } })]]),
  );

  return {
    authClientsByWorkspace: new Map([
      [TARGET_WS, new Set(["client_ws1_1"])],
      [SIBLING_WS, new Set(["client_ws10_1"])],
    ]),
    authSsoByWorkspace: new Map([
      [TARGET_WS, new Set(["sso_ws1"])],
      [SIBLING_WS, new Set(["sso_ws10"])],
    ]),
    domainRows,
    faults: {
      auth: false,
      crashAfterClaim: false,
      media: false,
      posthog: false,
      sql: false,
      userCleanup: false,
    },
    knownTargetErasureJobIds: new Set<string>([ERASURE_JOB_ID]),
    s3KeysByWorkspace: new Map([
      [TARGET_WS, new Set([`workspaces/${TARGET_WS}/media/med_1/hero.png`])],
      [SIBLING_WS, new Set([`workspaces/${SIBLING_WS}/media/med_keep/logo.png`])],
    ]),
    stripeCanceledSubs: new Set<string>(),
    stripeDetachedPms: new Set<string>(),
  };
};

const JsonValueSchema = Schema.fromJsonString(Schema.Json);
const utf8Encoder = new TextEncoder();

const makePureJsonResponse = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  body: string,
): HttpClientResponse.HttpClientResponse => {
  const bytes = utf8Encoder.encode(body);
  const headers = Headers.fromInput({ "content-type": "application/json" });
  const response: HttpClientResponse.HttpClientResponse = {
    [HttpClientResponse.TypeId]: HttpClientResponse.TypeId,
    [HttpIncomingMessage.TypeId]: HttpIncomingMessage.TypeId,
    [Inspectable.NodeInspectSymbol]() {
      return { _id: "HttpClientResponse", status };
    },
    arrayBuffer: Effect.succeed(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    ),
    cookies: Cookies.empty,
    formData: Effect.succeed(new FormData()),
    headers,
    json:
      body === ""
        ? Effect.succeed(null)
        : Schema.decodeEffect(JsonValueSchema)(body).pipe(
            Effect.mapError(
              (cause) =>
                new HttpClientError.HttpClientError({
                  reason: new HttpClientError.DecodeError({ cause, request, response }),
                }),
            ),
          ),
    pipe() {
      return pipeArguments(this, arguments);
    },
    remoteAddress: Option.none(),
    request,
    status,
    stream: Stream.make(bytes),
    text: Effect.succeed(body),
    toJSON() {
      return { _id: "HttpClientResponse", status };
    },
    upgrade: Effect.failSync(
      () =>
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.StatusCodeError({
            description: "HTTP upgrade unsupported in pure fake client",
            request,
            response,
          }),
        }),
    ),
    url: request.url,
    urlParamsBody: Effect.succeed(UrlParams.empty),
  };

  return response;
};

const makePurePublicHttpLayer = (boundaries: ExternalBoundaries): Layer.Layer<PublicHttp> => {
  const client = HttpClient.make((request) =>
    Effect.gen(function* () {
      yield* Effect.yieldNow;
      const url = new URL(request.url);
      if (request.method === "DELETE" && url.pathname.startsWith("/v1/subscriptions/")) {
        const subId = url.pathname.slice("/v1/subscriptions/".length);
        boundaries.stripeCanceledSubs.add(subId);

        return makePureJsonResponse(
          request,
          200,
          JSON.stringify({ id: subId, object: "subscription", status: "canceled" }),
        );
      }

      if (request.method === "GET" && url.pathname.endsWith("/payment_methods")) {
        const segments = url.pathname.split("/");
        const customer = segments[3] ?? "";
        let pmId: string | null = null;
        if (customer === "cus_ws1") {
          pmId = "pm_ws1_1";
        } else if (customer === "cus_ws10") {
          pmId = "pm_ws10_1";
        }

        return makePureJsonResponse(
          request,
          200,
          JSON.stringify({
            data: pmId !== null ? [{ id: pmId, object: "payment_method", type: "card" }] : [],
            has_more: false,
            object: "list",
            url: url.pathname,
          }),
        );
      }

      if (request.method === "POST" && url.pathname.endsWith("/detach")) {
        const segments = url.pathname.split("/");
        const pmId = segments[3] ?? "";
        if (pmId.length > 0) {
          boundaries.stripeDetachedPms.add(pmId);
        }

        return makePureJsonResponse(
          request,
          200,
          JSON.stringify({ id: pmId, object: "payment_method", type: "card" }),
        );
      }

      return makePureJsonResponse(request, 200, "{}");
    }),
  );

  return Layer.succeed(PublicHttp, {
    client,
    clientWithPolicy: () => client,
    execute: (request) => client.execute(request),
    executeWithPolicy: (request) => client.execute(request),
  });
};

const makeBoundaryLayers = (
  boundaries: ExternalBoundaries,
  templateAuth: PealBetterAuthShape,
  bug: string | undefined,
) => {
  const operationalStoreLayer: Layer.Layer<OperationalStore> = Layer.effect(
    OperationalStore,
    Effect.gen(function* () {
      const inner = yield* OperationalStore;
      const wrapped: OperationalStoreShape = {
        ...inner,
        claimDueJobs: (kind, { limit, leaseMs, share } = {}) =>
          bug === PLANTED_BUG && (kind === "erasure" || kind === "userCleanup")
            ? Effect.gen(function* () {
                const nowMs = yield* Clock.currentTimeMillis;
                const candidateIds =
                  kind === "userCleanup"
                    ? [USER_CLEANUP_JOB_ID]
                    : [...boundaries.knownTargetErasureJobIds].toSorted();
                const snapshots = yield* Effect.forEach(
                  candidateIds,
                  (jobId) => inner.getJob(jobId),
                  { concurrency: 1 },
                );
                const dueBeforeYield = snapshots.filter(
                  (job): job is ScheduledJobRecord =>
                    job !== null &&
                    job.kind === kind &&
                    job.status === "pending" &&
                    job.runAtMs <= nowMs,
                );
                yield* Effect.yieldNow;
                const claimed = yield* inner.claimDueJobs(kind, { limit, leaseMs, share });
                if (
                  Array.isReadonlyArrayNonEmpty(claimed) ||
                  Array.isReadonlyArrayEmpty(dueBeforeYield)
                ) {
                  return claimed;
                }

                return dueBeforeYield.slice(0, limit ?? 20).map((job) => ({
                  ...job,
                  attempts: job.attempts + 1,
                  status: "running" as const,
                }));
              })
            : inner.claimDueJobs(kind, { limit, leaseMs, share }),
        deleteUserData: (userId) =>
          Effect.gen(function* () {
            yield* Effect.yieldNow;
            if (boundaries.faults.userCleanup) {
              return yield* new OperationalStoreError({
                reason: "Simulated transient DB error in deleteUserData",
              });
            }

            return yield* inner.deleteUserData(userId);
          }),
        deleteWorkspaceData: (workspaceId) =>
          Effect.gen(function* () {
            yield* Effect.yieldNow;
            if (boundaries.faults.crashAfterClaim && workspaceId === TARGET_WS) {
              const completedJobs = yield* Effect.forEach(
                [...boundaries.knownTargetErasureJobIds],
                (jobId) => inner.getJob(jobId),
                { concurrency: 1 },
              );
              const hasCasCompletedJob = completedJobs.some(
                (job) => job !== null && job.status === "completed",
              );
              if (hasCasCompletedJob) {
                boundaries.faults.crashAfterClaim = false;

                return yield* Effect.die(
                  new Error("Simulated SIGTERM crash after CAS before deleteWorkspaceData"),
                );
              }
            }

            return yield* inner.deleteWorkspaceData(workspaceId);
          }),
        enqueueJob: (job) =>
          Effect.tap(inner.enqueueJob(job), () =>
            Effect.sync(() => {
              if (job.kind === "erasure" && job.workspaceId === TARGET_WS) {
                boundaries.knownTargetErasureJobIds.add(job.id);
              }
            }),
          ),
      };

      return wrapped;
    }),
  ).pipe(Layer.provide(OperationalStoreMemory));

  const mediaStorageLayer: Layer.Layer<MediaStorage> = Layer.succeed(MediaStorage, {
    abortMultipartUpload: () =>
      Effect.fail(new MediaStorageError({ reason: "Unused in erasure test" })),
    completeMultipartUpload: () =>
      Effect.fail(new MediaStorageError({ reason: "Unused in erasure test" })),
    deleteMediaFiles: () =>
      Effect.fail(new MediaStorageError({ reason: "Unused in erasure test" })),
    deleteWorkspaceMedia: (workspaceId) =>
      Effect.gen(function* () {
        yield* Effect.yieldNow;
        if (boundaries.faults.media) {
          return yield* new MediaStorageError({
            reason: `S3 503 during deleteObjects for ${workspaceId}`,
          });
        }

        const bucket = boundaries.s3KeysByWorkspace.get(workspaceId);
        if (bucket === undefined) {
          return 0;
        }
        const count = bucket.size;
        bucket.clear();
        yield* Effect.yieldNow;

        return count;
      }),
    hasObject: () => Effect.fail(new MediaStorageError({ reason: "Unused in erasure test" })),
    initiateMultipartUpload: () =>
      Effect.fail(new MediaStorageError({ reason: "Unused in erasure test" })),
    presignDownload: (objectKey) => Effect.succeed(`https://cdn.peal.example/${objectKey}`),
    presignUpload: (input) =>
      Effect.succeed({
        bucket: "peal-test-media",
        expiresInSeconds: 900,
        headers: {
          "content-length": String(input.byteSize),
          "content-type": input.mimeType,
        },
        objectKey: `workspaces/${input.workspaceId}/media/${input.mediaAssetId}/${input.filename}`,
        publicUrl: `https://cdn.peal.example/workspaces/${input.workspaceId}/media/${input.mediaAssetId}/${input.filename}`,
        uploadUrl: `https://s3.peal.example/workspaces/${input.workspaceId}/media/${input.mediaAssetId}/${input.filename}`,
        zeroRecompression: true as const,
      }),
    presignUploadParts: () =>
      Effect.fail(new MediaStorageError({ reason: "Unused in erasure test" })),
    storeObject: () => Effect.fail(new MediaStorageError({ reason: "Unused in erasure test" })),
  });

  const betterAuthLayer: Layer.Layer<PealBetterAuth, never, OperationalStore> = Layer.effect(
    PealBetterAuth,
    Effect.gen(function* () {
      const store = yield* OperationalStore;

      const deleteWorkspaceAuthDataStrict: PealBetterAuthShape["deleteWorkspaceAuthDataStrict"] = (
        workspaceId,
      ) =>
        Effect.gen(function* () {
          yield* Effect.yieldNow;
          if (boundaries.faults.auth) {
            return yield* new EnterpriseAuthError({
              reason: `Better Auth 503 for ${workspaceId}`,
            });
          }

          const apps = yield* store.listOAuthApps(workspaceId).pipe(
            Effect.mapError(
              (error) =>
                new EnterpriseAuthError({
                  reason: `Failed to list OAuth apps for ${workspaceId}: ${error.reason}`,
                }),
            ),
          );
          const clients = boundaries.authClientsByWorkspace.get(workspaceId);
          if (clients !== undefined) {
            for (const app of apps) {
              clients.delete(app.clientId);
            }
          }
          yield* Effect.yieldNow;
          boundaries.authSsoByWorkspace.get(workspaceId)?.clear();
        });

      return {
        ...templateAuth,
        deleteWorkspaceAuthData: (workspaceId) =>
          deleteWorkspaceAuthDataStrict(workspaceId).pipe(Effect.ignore),
        deleteWorkspaceAuthDataStrict,
      };
    }),
  );

  const posthogLayer: Layer.Layer<PostHogService> = Layer.effect(
    PostHogService,
    Effect.gen(function* () {
      const inner = yield* PostHogService;

      return {
        capture: inner.capture,
        erasePerson: (distinctId) =>
          Effect.gen(function* () {
            yield* Effect.yieldNow;
            if (boundaries.faults.posthog) {
              return yield* new ErasureDeliveryFailed({ reason: "PostHog 502 Bad Gateway" });
            }

            return yield* inner.erasePerson(distinctId);
          }),
        erasePersons: (distinctIds) =>
          Effect.gen(function* () {
            yield* Effect.yieldNow;
            if (boundaries.faults.posthog) {
              return yield* new ErasureDeliveryFailed({ reason: "PostHog 502 Bad Gateway" });
            }

            return yield* inner.erasePersons(distinctIds);
          }),
        getCapabilities: inner.getCapabilities,
        getCapturedEvents: inner.getCapturedEvents,
        getErasures: inner.getErasures,
      };
    }),
  ).pipe(Layer.provide(PostHogServiceMemory));

  const publicHttpLayer = makePurePublicHttpLayer(boundaries);

  const serverConfigLayer = ServerConfigTest({
    stripeApiKey: Option.some(Redacted.make("sk_test_erasure_tear")),
  });

  const sqlLayer = makeFakeDomainSqlLayer(boundaries);

  const coreDeps = Layer.mergeAll(
    operationalStoreLayer,
    mediaStorageLayer,
    betterAuthLayer.pipe(Layer.provide(operationalStoreLayer)),
    posthogLayer,
    publicHttpLayer,
    serverConfigLayer,
    sqlLayer,
  );

  const runtimeContextLayer = Layer.succeed(RuntimeContext, {
    Type: "Peal.TearRuntimeContext",
    env: {},
    get: <T>() => Effect.succeed<T | undefined>(undefined),
    id: "tear-erasure-worker",
    set: (key: string) => Effect.succeed(key),
  });

  const erasureNotifierLayer = ErasureCascadeLive.pipe(Layer.provide(coreDeps));

  return Layer.mergeAll(coreDeps, erasureNotifierLayer, runtimeContextLayer);
};

const seedWorkspaces = Effect.gen(function* () {
  const store = yield* OperationalStore;

  // Target workspace (ws_1)
  yield* store.upsertMembership({
    email: "owner@ws1.example",
    mfaEnabled: true,
    name: "Owner One",
    role: "owner",
    userId: OWNER_USER,
    workspaceId: TARGET_WS,
  });
  yield* store.upsertMembership({
    email: "member@ws1.example",
    mfaEnabled: false,
    name: "Member One",
    role: "editor",
    userId: MEMBER_USER,
    workspaceId: TARGET_WS,
  });
  yield* store.saveApiKey({
    createdAtIso: "2026-01-01T00:00:00.000Z",
    id: "key_ws1_1",
    lastUsedAtIso: null,
    name: "WS1 Key",
    prefix: "peal_ws1",
    revoked: false,
    role: "owner",
    scopes: ["workspace:write"],
    secretHash: "hash_ws1_1",
    userId: OWNER_USER,
    workspaceId: TARGET_WS,
  });
  yield* store.saveEncryptedToken({
    accessTokenCiphertext: "enc_ws1_social",
    accountKind: "social",
    accountRefId: "tok_ws1_social",
    expiresAtMs: INITIAL_CLOCK_MS + 3_600_000,
    externalAccountId: "ext_ws1_soc",
    handle: "@ws1",
    loginCustomerId: null,
    platform: "x",
    refreshTokenCiphertext: "enc_ref_ws1",
    scopes: "tweet.write",
    serviceUrl: null,
    workspaceId: TARGET_WS,
    xAnalyticsOptIn: false,
  });
  yield* store.saveEncryptedToken({
    accessTokenCiphertext: "enc_ws1_ad",
    accountKind: "ad",
    accountRefId: "tok_ws1_ad",
    expiresAtMs: INITIAL_CLOCK_MS + 3_600_000,
    externalAccountId: "ext_ws1_ad",
    handle: "ws1-ads",
    loginCustomerId: null,
    platform: "meta",
    refreshTokenCiphertext: null,
    scopes: "ads_management",
    serviceUrl: null,
    workspaceId: TARGET_WS,
    xAnalyticsOptIn: false,
  });
  yield* store.saveMediaAsset({
    byteSize: 4096,
    contentType: "image/png",
    createdAtIso: "2026-01-01T00:00:00.000Z",
    fileName: "hero.png",
    mediaAssetId: "med_1",
    objectKey: `workspaces/${TARGET_WS}/media/med_1/hero.png`,
    publicUrl: `https://cdn.peal.example/workspaces/${TARGET_WS}/media/med_1/hero.png`,
    workspaceId: TARGET_WS,
  });
  yield* store.createOAuthApp({
    clientId: "client_ws1_1",
    createdAtIso: "2026-01-01T00:00:00.000Z",
    createdByUserId: OWNER_USER,
    id: "app_ws1_1",
    name: "WS1 Agent",
    redirectUri: "https://app.ws1.example/cb",
    scopes: ["workspace:read"],
    status: "active",
    workspaceId: TARGET_WS,
  });
  yield* store.upsertWorkspaceBilling({
    billingEnabled: true,
    byoXAppConfigured: false,
    stripeCustomerId: "cus_ws1",
    stripeSubscriptionId: "sub_ws1",
    tier: "pro",
    workspaceId: TARGET_WS,
  });
  yield* store.recordAuditEvent({
    action: "post.scheduled",
    actorId: OWNER_USER,
    actorKind: "human",
    actorLabel: "Owner One",
    category: "workspace",
    createdAtIso: "2026-01-01T00:00:00.000Z",
    id: "aud_ws1_1",
    ipAddress: "198.51.100.1",
    metadataJson: "{}",
    targetId: "post_1",
    workspaceId: TARGET_WS,
  });
  yield* store.recordDeveloperLog({
    createdAtIso: "2026-01-01T00:00:00.000Z",
    endpoint: "/v1/posts",
    id: "log_ws1_1",
    kind: "api",
    latencyMs: 12,
    method: "POST",
    requestSummary: "{}",
    responseSummary: "{}",
    statusCode: 200,
    workspaceId: TARGET_WS,
  });
  yield* store.saveWebhookEndpoint({
    createdAtIso: "2026-01-01T00:00:00.000Z",
    events: ["post.published"],
    id: "wh_ws1_1",
    revoked: false,
    secretCiphertext: "enc_wh_ws1",
    url: "https://hooks.ws1.example/events",
    workspaceId: TARGET_WS,
  });
  yield* store.saveVisitorToken({
    expiresAtMs: INITIAL_CLOCK_MS + 86_400_000,
    kind: "review",
    metadataJson: "{}",
    resourceId: "batch_ws1",
    revoked: false,
    tokenHash: "vis_ws1_1",
    workspaceId: TARGET_WS,
  });
  yield* store.upsertSamlConfig({
    acsUrl: "https://api.peal.example/saml/acs",
    certificate: "CERT",
    domain: "ws1.example",
    domainVerified: true,
    enabled: true,
    entityId: "https://idp.ws1.example",
    issuer: "https://idp.ws1.example",
    metadataUrl: "https://idp.ws1.example/meta",
    providerId: "sso_ws1",
    workspaceId: TARGET_WS,
  });
  yield* store.upsertScimConfig({
    connectionId: "scim_ws1",
    enabled: true,
    endpointUrl: "https://api.peal.example/scim",
    lastSyncedAt: "2026-01-01T00:00:00.000Z",
    syncedMembersCount: 2,
    tokenHash: "scim_hash_ws1",
    tokenPrefix: "scim_ws1",
    workspaceId: TARGET_WS,
  });
  yield* store.saveByoXApp({
    clientId: "byox_ws1",
    clientSecretCiphertext: "enc_byox_ws1",
    updatedAtIso: "2026-01-01T00:00:00.000Z",
    workspaceId: TARGET_WS,
  });
  yield* store.enqueueJob({
    fingerprint: "fp_ws1_0",
    id: "pub_ws1_0",
    kind: "publishPost",
    maxAttempts: 3,
    payloadJson: "{}",
    runAtMs: INITIAL_CLOCK_MS,
    targetRef: "post_ws1_0",
    workspaceId: TARGET_WS,
  });

  // Sibling unrelated workspace (ws_10) — deliberate prefix collision with ws_1
  yield* store.upsertMembership({
    email: "keep@ws10.example",
    mfaEnabled: true,
    name: "Keep Owner",
    role: "owner",
    userId: KEEP_USER,
    workspaceId: SIBLING_WS,
  });
  yield* store.upsertMembership({
    email: "cleanup@ws10.example",
    mfaEnabled: false,
    name: "Deleted Ghost",
    role: "editor",
    userId: CLEANUP_USER,
    workspaceId: SIBLING_WS,
  });
  yield* store.saveApiKey({
    createdAtIso: "2026-01-01T00:00:00.000Z",
    id: "key_ws10_keep",
    lastUsedAtIso: null,
    name: "WS10 Keep Key",
    prefix: "peal_k",
    revoked: false,
    role: "owner",
    scopes: ["workspace:write"],
    secretHash: "hash_ws10_keep",
    userId: KEEP_USER,
    workspaceId: SIBLING_WS,
  });
  yield* store.saveApiKey({
    createdAtIso: "2026-01-01T00:00:00.000Z",
    id: "key_ws10_cleanup",
    lastUsedAtIso: null,
    name: "Deleted User Key",
    prefix: "peal_c",
    revoked: false,
    role: "editor",
    scopes: ["workspace:read"],
    secretHash: "hash_ws10_cleanup",
    userId: CLEANUP_USER,
    workspaceId: SIBLING_WS,
  });
  yield* store.saveEncryptedToken({
    accessTokenCiphertext: "enc_ws10_social",
    accountKind: "social",
    accountRefId: "tok_ws10_social",
    expiresAtMs: INITIAL_CLOCK_MS + 3_600_000,
    externalAccountId: "ext_ws10_soc",
    handle: "@ws10",
    loginCustomerId: null,
    platform: "x",
    refreshTokenCiphertext: "enc_ref_ws10",
    scopes: "tweet.write",
    serviceUrl: null,
    workspaceId: SIBLING_WS,
    xAnalyticsOptIn: false,
  });
  yield* store.saveMediaAsset({
    byteSize: 2048,
    contentType: "image/png",
    createdAtIso: "2026-01-01T00:00:00.000Z",
    fileName: "logo.png",
    mediaAssetId: "med_keep",
    objectKey: `workspaces/${SIBLING_WS}/media/med_keep/logo.png`,
    publicUrl: `https://cdn.peal.example/workspaces/${SIBLING_WS}/media/med_keep/logo.png`,
    workspaceId: SIBLING_WS,
  });
  yield* store.createOAuthApp({
    clientId: "client_ws10_1",
    createdAtIso: "2026-01-01T00:00:00.000Z",
    createdByUserId: KEEP_USER,
    id: "app_ws10_1",
    name: "WS10 Agent",
    redirectUri: "https://app.ws10.example/cb",
    scopes: ["workspace:read"],
    status: "active",
    workspaceId: SIBLING_WS,
  });
  yield* store.upsertWorkspaceBilling({
    billingEnabled: true,
    byoXAppConfigured: false,
    stripeCustomerId: "cus_ws10",
    stripeSubscriptionId: "sub_ws10",
    tier: "agency",
    workspaceId: SIBLING_WS,
  });
  yield* store.recordAuditEvent({
    action: "workspace.created",
    actorId: KEEP_USER,
    actorKind: "human",
    actorLabel: "Keep Owner",
    category: "workspace",
    createdAtIso: "2026-01-01T00:00:00.000Z",
    id: "aud_ws10_1",
    ipAddress: "198.51.100.10",
    metadataJson: "{}",
    targetId: SIBLING_WS,
    workspaceId: SIBLING_WS,
  });
  yield* store.enqueueJob({
    fingerprint: "fp_ws10_0",
    id: "pub_ws10_0",
    kind: "publishPost",
    maxAttempts: 3,
    payloadJson: "{}",
    runAtMs: INITIAL_CLOCK_MS,
    targetRef: "post_ws10_0",
    workspaceId: SIBLING_WS,
  });
  yield* store.enqueueJob({
    fingerprint: null,
    id: USER_CLEANUP_JOB_ID,
    kind: "userCleanup",
    maxAttempts: 3,
    payloadJson: JSON.stringify({ userId: CLEANUP_USER }),
    runAtMs: INITIAL_CLOCK_MS,
    targetRef: CLEANUP_USER,
    workspaceId: USER_CLEANUP_JOB_WORKSPACE_ID,
  });
});

const readJobSnap = (
  job: Awaited<ReturnType<OperationalStoreShape["getJob"]>> extends Effect.Effect<infer A, infer _E>
    ? A
    : never,
): JobSnap | null =>
  job === null
    ? null
    : {
        attempts: job.attempts,
        lastError: job.lastError,
        maxAttempts: job.maxAttempts,
        runAtMs: job.runAtMs,
        status: job.status,
      };

const captureSnapshot = (
  app: ErasureApp,
): Effect.Effect<ErasureSnap, OperationalStoreError, AppServices> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const posthog = yield* PostHogService;
    const nowMs = yield* Clock.currentTimeMillis;

    const erasureJob = yield* store.getJob(ERASURE_JOB_ID);
    const userCleanupJob = yield* store.getJob(USER_CLEANUP_JOB_ID);
    const targetMembers = yield* store.listWorkspaceMembers(TARGET_WS);
    const targetApiKeys = yield* store.listApiKeys(TARGET_WS);
    const targetTokens = yield* store.listWorkspaceTokens(TARGET_WS);
    const targetOAuthApps = yield* store.listOAuthApps(TARGET_WS);
    const targetBilling = yield* store.getWorkspaceBilling(TARGET_WS);
    const targetAudit = yield* store.listAuditEvents(TARGET_WS);
    const targetDevLogs = yield* store.listDeveloperLogs(TARGET_WS);
    const targetWebhooks = yield* store.listActiveWebhookEndpoints(TARGET_WS);
    const targetVisitor = yield* store.findVisitorTokenByHash("vis_ws1_1");
    const targetSaml = yield* store.getSamlConfig(TARGET_WS);
    const targetScim = yield* store.getScimConfig(TARGET_WS);
    const targetByoX = yield* store.getByoXApp(TARGET_WS);

    const targetMediaAssets = yield* Effect.forEach(
      [...app.knownTargetAssetIds].toSorted(),
      (assetId) =>
        store
          .getMediaAsset(TARGET_WS, assetId)
          .pipe(Effect.map((found) => (found !== null ? assetId : null))),
      { concurrency: 1 },
    );
    const targetPublishJobs = yield* Effect.forEach(
      [...app.knownTargetPublishJobIds].toSorted(),
      (jobId) => store.getJob(jobId).pipe(Effect.map((found) => (found !== null ? jobId : null))),
      { concurrency: 1 },
    );
    const continuationJobEntries = yield* Effect.forEach(
      [...app.boundaries.knownTargetErasureJobIds].filter((id) => id !== ERASURE_JOB_ID).toSorted(),
      (jobId) =>
        store
          .getJob(jobId)
          .pipe(
            Effect.map((found): ContinuationJobSnap | null =>
              found !== null
                ? { attempts: found.attempts, id: found.id, status: found.status }
                : null,
            ),
          ),
      { concurrency: 1 },
    );
    const activeContinuationJobs: ContinuationJobSnap[] = continuationJobEntries.filter(
      (entry): entry is ContinuationJobSnap => entry !== null,
    );

    const siblingMembers = yield* store.listWorkspaceMembers(SIBLING_WS);
    const siblingKeepKey = yield* store.findApiKeyByHash("hash_ws10_keep");
    const cleanupUserKey = yield* store.findApiKeyByHash("hash_ws10_cleanup");
    const cleanupUserMemberships = yield* store.listMembershipsForUser(CLEANUP_USER);
    const siblingTokens = yield* store.listWorkspaceTokens(SIBLING_WS);
    const siblingMedia = yield* store.getMediaAsset(SIBLING_WS, "med_keep");
    const siblingApps = yield* store.listOAuthApps(SIBLING_WS);
    const siblingBilling = yield* store.getWorkspaceBilling(SIBLING_WS);
    const siblingAudit = yield* store.listAuditEvents(SIBLING_WS);
    const siblingPublishJob = yield* store.getJob("pub_ws10_0");
    const posthogErasures = yield* posthog.getErasures;

    const targetWorkspaceDom = app.boundaries.domainRows.get(TARGET_WORKSPACE_OBJECT);
    const targetPostDom = app.boundaries.domainRows.get(TARGET_POST_OBJECT);
    const targetDomainTombstonePresent = (targetWorkspaceDom?.get("meta") ?? "").includes(
      '"_tag":"Erased"',
    );
    const targetDomainNonTombstoneKeys = [
      ...globalThis.Array.from(targetWorkspaceDom?.keys() ?? [])
        .filter((storageKey) => storageKey !== "meta")
        .map((storageKey) => `${TARGET_WORKSPACE_OBJECT}:${storageKey}`),
      ...globalThis.Array.from(targetPostDom?.keys() ?? []).map(
        (storageKey) => `${TARGET_POST_OBJECT}:${storageKey}`,
      ),
    ].toSorted();

    const siblingWorkspaceDom = app.boundaries.domainRows.get(SIBLING_WORKSPACE_OBJECT);
    const siblingPostDom = app.boundaries.domainRows.get(SIBLING_POST_OBJECT);
    const siblingDomainKeys = [
      ...globalThis.Array.from(siblingWorkspaceDom?.keys() ?? []).map(
        (storageKey) => `${SIBLING_WORKSPACE_OBJECT}:${storageKey}`,
      ),
      ...globalThis.Array.from(siblingPostDom?.keys() ?? []).map(
        (storageKey) => `${SIBLING_POST_OBJECT}:${storageKey}`,
      ),
    ].toSorted();

    return {
      activeContinuationJobs,
      activeFaults: { ...app.boundaries.faults },
      cleanupUserKeyRevoked: cleanupUserKey?.revoked ?? true,
      cleanupUserMemberships: cleanupUserMemberships.map((member) => member.workspaceId).toSorted(),
      erasureJob: readJobSnap(erasureJob),
      nowMs,
      posthogErasures: [...new Set(posthogErasures)].toSorted(),
      siblingAuditCount: siblingAudit.length,
      siblingBillingSub: siblingBilling?.stripeSubscriptionId ?? null,
      siblingDomainKeys,
      siblingKeepKeyRevoked: siblingKeepKey?.revoked ?? true,
      siblingMediaAssetPresent: siblingMedia !== null,
      siblingMembers: siblingMembers.map((member) => member.userId).toSorted(),
      siblingOAuthApps: siblingApps.map((oauthApp) => oauthApp.clientId).toSorted(),
      siblingOAuthClients: [
        ...(app.boundaries.authClientsByWorkspace.get(SIBLING_WS) ?? []),
      ].toSorted(),
      siblingPublishJobPresent: siblingPublishJob !== null,
      siblingS3Keys: [...(app.boundaries.s3KeysByWorkspace.get(SIBLING_WS) ?? [])].toSorted(),
      siblingSsoProviders: [
        ...(app.boundaries.authSsoByWorkspace.get(SIBLING_WS) ?? []),
      ].toSorted(),
      siblingStripeCanceled: app.boundaries.stripeCanceledSubs.has("sub_ws10"),
      siblingStripeDetached: app.boundaries.stripeDetachedPms.has("pm_ws10_1"),
      siblingTokens: siblingTokens.map((token) => token.accountRefId).toSorted(),
      targetApiKeys: targetApiKeys.map((apiKey) => apiKey.id).toSorted(),
      targetAuditCount: targetAudit.length,
      targetBillingSub: targetBilling?.stripeSubscriptionId ?? null,
      targetByoXPresent: targetByoX !== null,
      targetDevLogCount: targetDevLogs.length,
      targetDomainNonTombstoneKeys,
      targetDomainTombstonePresent,
      targetMediaAssetIds: targetMediaAssets.filter((id): id is string => id !== null),
      targetMembers: targetMembers.map((member) => member.userId).toSorted(),
      targetOAuthApps: targetOAuthApps.map((oauthApp) => oauthApp.clientId).toSorted(),
      targetOAuthClients: [
        ...(app.boundaries.authClientsByWorkspace.get(TARGET_WS) ?? []),
      ].toSorted(),
      targetPublishJobIds: targetPublishJobs.filter((id): id is string => id !== null),
      targetS3Keys: [...(app.boundaries.s3KeysByWorkspace.get(TARGET_WS) ?? [])].toSorted(),
      targetSamlPresent: targetSaml !== null,
      targetScimPresent: targetScim !== null,
      targetSsoProviders: [...(app.boundaries.authSsoByWorkspace.get(TARGET_WS) ?? [])].toSorted(),
      targetStripeCanceled: app.boundaries.stripeCanceledSubs.has("sub_ws1"),
      targetStripeDetached: app.boundaries.stripeDetachedPms.has("pm_ws1_1"),
      targetTokens: targetTokens.map((token) => token.accountRefId).toSorted(),
      targetVisitorTokenPresent: targetVisitor !== null,
      targetWebhookCount: targetWebhooks.length,
      userCleanupJob: readJobSnap(userCleanupJob),
    };
  });

const observeSnapshot = (app: ErasureApp): ErasureSnap =>
  Effect.runSync(captureSnapshot(app).pipe(Effect.provideContext(app.services), Effect.orDie));

const erasureHost = host<ErasureApp, Act, typeof ReplySchema.Type, ErasureSnap>({
  act: async (app, action) => {
    const runOnSched = <A>(effect: Effect.Effect<A, never, AppServices>, label: string) =>
      app.sched.run(effect.pipe(Effect.provideContext(app.services)), { label });

    if (action.op === "triggerPurge") {
      return await runOnSched(
        Effect.gen(function* () {
          const notifier = yield* ErasureNotifier;
          const exit = yield* Effect.exit(
            notifier.purgeWorkspace({ erasedBy: OWNER_USER, workspaceId: TARGET_WS }),
          );

          return {
            kind: "purge" as const,
            purged: Exit.isSuccess(exit) && exit.value.purged,
            worker: action.worker,
          };
        }),
        `triggerPurge:${action.worker}`,
      );
    }

    if (action.op === "enqueueErasure") {
      return await runOnSched(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const nowMs = yield* Clock.currentTimeMillis;
          yield* store
            .enqueueJob({
              fingerprint: null,
              id: ERASURE_JOB_ID,
              kind: "erasure",
              maxAttempts: action.maxAttempts,
              payloadJson: JSON.stringify({
                actorUserId: OWNER_USER,
                memberUserIds: [OWNER_USER, MEMBER_USER],
                workspaceId: TARGET_WS,
              }),
              runAtMs: nowMs,
              targetRef: TARGET_WS,
              workspaceId: TARGET_WS,
            })
            .pipe(Effect.ignore);

          return { kind: "enqueued" as const };
        }),
        "enqueueErasure",
      );
    }

    if (action.op === "tickErasure") {
      return await runOnSched(
        Effect.gen(function* () {
          const exit = yield* Effect.exit(runErasureOnce(10));
          if (Exit.isFailure(exit)) {
            return {
              crashed: true,
              erasedWorkspaces: 0,
              failedErasures: 0,
              kind: "erasureTick" as const,
              purgedTablesTotal: 0,
              worker: action.worker,
            };
          }

          const summary = exit.value;

          return {
            crashed: false,
            erasedWorkspaces: summary.erasedWorkspaces,
            failedErasures: summary.failedErasures,
            kind: "erasureTick" as const,
            purgedTablesTotal: summary.purgedTablesTotal,
            worker: action.worker,
          };
        }),
        `tickErasure:${action.worker}`,
      );
    }

    if (action.op === "tickUserCleanup") {
      return await runOnSched(
        Effect.gen(function* () {
          const summary = yield* Effect.orDie(runUserCleanupOnce(10));

          return {
            cleanedUsers: summary.cleanedUsers,
            failedCleanups: summary.failedCleanups,
            kind: "userCleanupTick" as const,
            worker: action.worker,
          };
        }),
        `tickUserCleanup:${action.worker}`,
      );
    }

    if (action.op === "advanceClock") {
      return await runOnSched(
        Effect.gen(function* () {
          yield* Effect.sync(() => {
            app.sched.runtime.advanceClockByMs(action.deltaMs);
          });
          yield* Effect.yieldNow;
          const nowMs = yield* Clock.currentTimeMillis;

          return { kind: "clock" as const, nowMs };
        }),
        `advanceClock:${String(action.deltaMs)}`,
      );
    }

    if (action.op === "setFault") {
      return await runOnSched(
        Effect.gen(function* () {
          app.boundaries.faults[action.target] = action.enabled;

          return { kind: "faultUpdated" as const };
        }),
        `setFault:${action.target}`,
      );
    }

    if (action.op === "recoverAllFaults") {
      return await runOnSched(
        Effect.gen(function* () {
          app.boundaries.faults.auth = false;
          app.boundaries.faults.crashAfterClaim = false;
          app.boundaries.faults.media = false;
          app.boundaries.faults.posthog = false;
          app.boundaries.faults.sql = false;
          app.boundaries.faults.userCleanup = false;

          return { kind: "faultUpdated" as const };
        }),
        "recoverAllFaults",
      );
    }

    if (action.op === "raceInFlightAsset") {
      return await runOnSched(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const assetId = `med_race_${String(action.seq)}`;
          const objectKey = `workspaces/${TARGET_WS}/media/${assetId}/upload.png`;
          const owner = yield* store
            .getMembership(TARGET_WS, OWNER_USER)
            .pipe(Effect.orElseSucceed(() => null));
          if (owner === null) {
            return {
              created: false,
              id: assetId,
              kind: "raced" as const,
              resource: "asset" as const,
            };
          }

          app.knownTargetAssetIds.add(assetId);
          app.boundaries.s3KeysByWorkspace.get(TARGET_WS)?.add(objectKey);
          yield* Effect.yieldNow;
          yield* store
            .saveMediaAsset({
              byteSize: 1024,
              contentType: "image/png",
              createdAtIso: "2026-01-01T00:00:00.000Z",
              fileName: "upload.png",
              mediaAssetId: assetId,
              objectKey,
              publicUrl: `https://cdn.peal.example/${objectKey}`,
              workspaceId: TARGET_WS,
            })
            .pipe(Effect.ignore);

          return {
            created: true,
            id: assetId,
            kind: "raced" as const,
            resource: "asset" as const,
          };
        }),
        `raceAsset:${String(action.seq)}`,
      );
    }

    if (action.op === "raceInFlightMember") {
      return await runOnSched(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const userId = `usr_late_${String(action.seq)}`;
          const owner = yield* store
            .getMembership(TARGET_WS, OWNER_USER)
            .pipe(Effect.orElseSucceed(() => null));
          if (owner === null) {
            return {
              created: false,
              id: userId,
              kind: "raced" as const,
              resource: "member" as const,
            };
          }

          yield* Effect.yieldNow;
          yield* store
            .upsertMembership({
              email: `${userId}@ws1.example`,
              mfaEnabled: false,
              name: `Late ${String(action.seq)}`,
              role: "editor",
              userId,
              workspaceId: TARGET_WS,
            })
            .pipe(Effect.ignore);

          return {
            created: true,
            id: userId,
            kind: "raced" as const,
            resource: "member" as const,
          };
        }),
        `raceMember:${String(action.seq)}`,
      );
    }

    if (action.op === "raceInFlightOAuthApp") {
      return await runOnSched(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const appId = `app_ws1_race_${String(action.seq)}`;
          const clientId = `client_ws1_race_${String(action.seq)}`;
          const owner = yield* store
            .getMembership(TARGET_WS, OWNER_USER)
            .pipe(Effect.orElseSucceed(() => null));
          if (owner === null) {
            return {
              created: false,
              id: clientId,
              kind: "raced" as const,
              resource: "oauthApp" as const,
            };
          }

          app.boundaries.authClientsByWorkspace.get(TARGET_WS)?.add(clientId);
          yield* Effect.yieldNow;
          yield* store
            .createOAuthApp({
              clientId,
              createdAtIso: "2026-01-01T00:00:00.000Z",
              createdByUserId: OWNER_USER,
              id: appId,
              name: `Race App ${String(action.seq)}`,
              redirectUri: "https://app.ws1.example/cb",
              scopes: ["workspace:read"],
              status: "active",
              workspaceId: TARGET_WS,
            })
            .pipe(Effect.ignore);

          return {
            created: true,
            id: clientId,
            kind: "raced" as const,
            resource: "oauthApp" as const,
          };
        }),
        `raceOAuthApp:${String(action.seq)}`,
      );
    }

    return await runOnSched(
      Effect.gen(function* () {
        const store = yield* OperationalStore;
        const jobId = `pub_ws1_race_${String(action.seq)}`;
        const nowMs = yield* Clock.currentTimeMillis;
        const claimed = yield* store
          .claimDueJobs("publishPost", { limit: 1 })
          .pipe(Effect.orElseSucceed(() => []));
        const targetJob = claimed.find((job) => job.workspaceId === TARGET_WS);
        if (targetJob !== undefined) {
          yield* Effect.yieldNow;
          yield* store
            .completeJob({
              workspaceId: TARGET_WS,
              jobId: targetJob.id,
              expectedAttempts: targetJob.attempts,
            })
            .pipe(Effect.ignore);

          return {
            created: false,
            id: targetJob.id,
            kind: "raced" as const,
            resource: "publishJob" as const,
          };
        }

        const owner = yield* store
          .getMembership(TARGET_WS, OWNER_USER)
          .pipe(Effect.orElseSucceed(() => null));
        if (owner === null) {
          return {
            created: false,
            id: jobId,
            kind: "raced" as const,
            resource: "publishJob" as const,
          };
        }

        app.knownTargetPublishJobIds.add(jobId);
        yield* store
          .enqueueJob({
            fingerprint: `fp_ws1_${String(action.seq)}`,
            id: jobId,
            kind: "publishPost",
            maxAttempts: 3,
            payloadJson: "{}",
            runAtMs: nowMs,
            targetRef: jobId,
            workspaceId: TARGET_WS,
          })
          .pipe(Effect.ignore);

        return {
          created: true,
          id: jobId,
          kind: "raced" as const,
          resource: "publishJob" as const,
        };
      }),
      `racePublishJob:${String(action.seq)}`,
    );
  },
  close: async (app) => {
    const disposePromise = app.sched.runtime.runEffect(app.runtime.disposeEffect);
    await app.sched.runtime.settleBoot();
    await disposePromise;
    app.sched.teardown();
  },
  observe: (app) => observeSnapshot(app),
  open: async (context) => {
    const templateAuth = await getTemplateAuth();
    const sched = new EffectHostScheduler({
      autoAdvance: false,
      maxOpsBeforeYield: 6,
      runtime: { epochMillis: INITIAL_CLOCK_MS },
      seed: context.seed,
    });
    const boundaries = makeInitialBoundaries();
    const appLayer = Layer.mergeAll(
      makeBoundaryLayers(boundaries, templateAuth, context.bug),
      sched.runtime.layer,
    );
    const runtime = ManagedRuntime.make(appLayer);
    const servicesPromise = sched.runtime.runEffect(runtime.contextEffect);
    await sched.runtime.settleBoot();
    const services = await servicesPromise;

    const app: ErasureApp = {
      boundaries,
      knownTargetAssetIds: new Set(["med_1"]),
      knownTargetPublishJobIds: new Set(["pub_ws1_0"]),
      knownTargetTokenIds: new Set(["tok_ws1_social", "tok_ws1_ad"]),
      runtime,
      sched,
      services,
    };

    const initPromise = sched.runtime.runEffect(
      seedWorkspaces.pipe(Effect.provideContext(services)),
    );
    await sched.runtime.settleBoot();
    await initPromise;

    return app;
  },
  scheduler: (app) => app.sched,
});

export default test<Act, State, { readonly worker: typeof erasureHost }>({
  act(world, action) {
    if (action.op === "enqueueErasure") {
      world.state.erasureEnqueueCount += 1;
    }

    if (world.step !== world.state.lastStep) {
      world.state.lastStep = world.step;
      world.state.roundErasureTickFails = 0;
      world.state.roundErasureTickSuccesses = 0;
    }

    if (
      action.op === "raceInFlightAsset" ||
      action.op === "raceInFlightMember" ||
      action.op === "raceInFlightOAuthApp" ||
      action.op === "raceInFlightPublishJob"
    ) {
      world.state.nextRaceSeq += 1;
    }

    world.hosts.worker.send(action);
  },
  bug: PLANTED_BUG,
  check(world) {
    const snap = world.snapshots.worker;

    // 1. Unrelated sibling workspace (ws_10) MUST NEVER be affected by ws_1 erasure.
    assert(
      snap.siblingMembers.includes(KEEP_USER),
      "unrelated-ws-membership-preserved",
      `Unrelated workspace ${SIBLING_WS} lost owner ${KEEP_USER}`,
    );
    assert(
      !snap.siblingKeepKeyRevoked,
      "unrelated-ws-apikey-preserved",
      `Unrelated workspace ${SIBLING_WS} owner API key was revoked`,
    );
    expect(snap.siblingTokens, "unrelated-ws-tokens-preserved").toEqual(["tok_ws10_social"]);
    assert(
      snap.siblingMediaAssetPresent,
      "unrelated-ws-media-db-preserved",
      `Unrelated workspace ${SIBLING_WS} media asset metadata was deleted`,
    );
    expect(snap.siblingS3Keys, "unrelated-ws-s3-media-preserved").toEqual([
      `workspaces/${SIBLING_WS}/media/med_keep/logo.png`,
    ]);
    expect(snap.siblingOAuthApps, "unrelated-ws-oauth-apps-preserved").toEqual(["client_ws10_1"]);
    expect(snap.siblingOAuthClients, "unrelated-ws-betterauth-clients-preserved").toEqual([
      "client_ws10_1",
    ]);
    expect(snap.siblingSsoProviders, "unrelated-ws-betterauth-sso-preserved").toEqual(["sso_ws10"]);
    expect(snap.siblingBillingSub, "unrelated-ws-billing-preserved").toEqual("sub_ws10");
    assert(
      !snap.siblingStripeCanceled && !snap.siblingStripeDetached,
      "unrelated-ws-stripe-untouched",
      `Unrelated workspace ${SIBLING_WS} Stripe subscription or payment method was touched`,
    );
    assert(
      snap.siblingAuditCount >= 1,
      "unrelated-ws-audit-preserved",
      `Unrelated workspace ${SIBLING_WS} audit log was deleted`,
    );
    assert(
      snap.siblingPublishJobPresent,
      "unrelated-ws-jobs-preserved",
      `Unrelated workspace ${SIBLING_WS} publish job was deleted`,
    );
    expect(snap.siblingDomainKeys, "unrelated-ws-domain-objects-preserved").toEqual([
      `${SIBLING_POST_OBJECT}:meta`,
      `${SIBLING_WORKSPACE_OBJECT}:events/1`,
      `${SIBLING_WORKSPACE_OBJECT}:meta`,
    ]);
    assert(
      !snap.posthogErasures.includes(KEEP_USER),
      "unrelated-user-not-erased-in-posthog",
      `Unrelated user ${KEEP_USER} was erased in PostHog`,
    );

    // 2. Domain tombstone MUST remain preserved so ErasedWorkspaceStaysErased holds across restarts.
    assert(
      snap.targetDomainTombstonePresent,
      "erased-workspace-tombstone-preserved",
      `Workspace/${TARGET_WS} Erased tombstone was deleted from alchemy_domain_objects`,
    );

    // 3. Job state, crash-safety continuation & attempt bounds.
    if (snap.erasureJob !== null) {
      assert(
        snap.erasureJob.attempts <= snap.erasureJob.maxAttempts,
        "erasure-attempts-within-max",
        `Erasure job exceeded maxAttempts (${String(snap.erasureJob.attempts)} > ${String(snap.erasureJob.maxAttempts)})`,
      );
      if (
        snap.erasureJob.status === "failed" ||
        (snap.erasureJob.status === "pending" && snap.erasureJob.attempts > 0)
      ) {
        assert(
          snap.erasureJob.lastError !== null && snap.erasureJob.lastError.length > 0,
          "failed-erasure-records-error",
          `Retried/failed erasure job missing lastError (status=${snap.erasureJob.status})`,
        );
      }
      if (snap.erasureJob.status === "completed") {
        assert(
          snap.activeContinuationJobs.some(
            (job) => job.status === "pending" || job.status === "running",
          ),
          "crash-after-cas-preserves-pending-erasure-job",
          `Erasure job ${ERASURE_JOB_ID} is completed without deleteWorkspaceData running and no pending continuation job remains`,
        );
      }
    }

    if (snap.userCleanupJob !== null) {
      assert(
        snap.userCleanupJob.attempts <= snap.userCleanupJob.maxAttempts,
        "user-cleanup-attempts-within-max",
        `userCleanup job exceeded maxAttempts (${String(snap.userCleanupJob.attempts)} > ${String(snap.userCleanupJob.maxAttempts)})`,
      );
      if (snap.userCleanupJob.status === "completed") {
        expect(snap.cleanupUserMemberships, "user-cleanup-purges-memberships").toEqual([]);
        assert(
          snap.cleanupUserKeyRevoked,
          "user-cleanup-revokes-api-keys",
          `Deleted user ${CLEANUP_USER} API key remained active after userCleanup completed`,
        );
        assert(
          snap.posthogErasures.includes(CLEANUP_USER),
          "user-cleanup-erases-posthog-person",
          `Deleted user ${CLEANUP_USER} was not erased in PostHog after userCleanup completed`,
        );
      }
    }

    if (world.state.userCleanupReportedCount > 0) {
      expect(snap.userCleanupJob, "user-cleanup-deleted-after-completion").toEqual(null);
      expect(snap.cleanupUserMemberships, "user-cleanup-purges-memberships").toEqual([]);
      assert(
        snap.cleanupUserKeyRevoked,
        "user-cleanup-revokes-api-keys",
        `Deleted user ${CLEANUP_USER} API key remained active after userCleanup completed`,
      );
      assert(
        snap.posthogErasures.includes(CLEANUP_USER),
        "user-cleanup-erases-posthog-person",
        `Deleted user ${CLEANUP_USER} was not erased in PostHog after userCleanup completed`,
      );
    }

    assert(
      world.state.userCleanupReportedCount <= 1,
      "user-cleanup-reported-at-most-once",
      `userCleanup job ${USER_CLEANUP_JOB_ID} was reported cleaned ${String(world.state.userCleanupReportedCount)} times`,
    );

    if (world.state.erasureEnqueueCount === 1 && world.state.purgeFailureCount === 0) {
      assert(
        world.state.erasureTickSuccessCount <= 1,
        "erasure-tick-fenced-single-completion",
        `Single erasure job was reported completed ${String(world.state.erasureTickSuccessCount)} times across lease expiry`,
      );
    }

    if (world.state.roundErasureTickSuccesses > 0 && world.state.roundErasureTickFails > 0) {
      assert(
        snap.erasureJob !== null,
        "stale-erasure-never-clobbers-reclaimed-retry",
        "Stale erasure attempt wiped a newer reclaimed attempt's failed/pending retry job via unfenced deleteWorkspaceData",
      );
    }

    // 4. Fail-closed invariant before erasure completes: partial step failure must NOT wipe operational data.
    if (!world.state.erasureSucceededEver) {
      assert(
        snap.targetMembers.includes(OWNER_USER) && snap.targetMembers.includes(MEMBER_USER),
        "partial-failure-preserves-operational-members",
        "Operational workspace members disappeared before erasure ever succeeded",
      );
      expect(snap.targetBillingSub, "partial-failure-preserves-billing").toEqual("sub_ws1");
    }

    // 5. Post-erasure zero-leak invariants once deleteWorkspaceData has purged ws_1.
    const operationalPurged =
      world.state.erasureSucceededEver && !snap.targetMembers.includes(OWNER_USER);
    if (operationalPurged) {
      assert(
        !snap.targetMembers.includes(OWNER_USER) && !snap.targetMembers.includes(MEMBER_USER),
        "post-erasure-no-memberships",
        `Initial members leaked after erasure: ${snap.targetMembers.join(", ")}`,
      );
      assert(
        snap.targetTokens.length === 0,
        "post-erasure-no-oauth-tokens",
        `OAuth tokens leaked after erasure: ${snap.targetTokens.join(", ")}`,
      );
      assert(
        snap.targetApiKeys.length === 0,
        "post-erasure-no-api-keys",
        `API keys leaked after erasure: ${snap.targetApiKeys.join(", ")}`,
      );
      assert(
        !snap.targetMediaAssetIds.includes("med_1"),
        "post-erasure-no-media-db-rows",
        `Initial media asset DB row leaked after erasure: ${snap.targetMediaAssetIds.join(", ")}`,
      );
      assert(
        !snap.targetOAuthApps.includes("client_ws1_1"),
        "post-erasure-no-oauth-apps",
        `Initial OAuth app leaked after erasure: ${snap.targetOAuthApps.join(", ")}`,
      );
      expect(snap.targetBillingSub, "post-erasure-no-billing-snapshot").toEqual(null);
      expect(snap.targetAuditCount, "post-erasure-no-audit-events").toEqual(0);
      expect(snap.targetDevLogCount, "post-erasure-no-dev-logs").toEqual(0);
      expect(snap.targetWebhookCount, "post-erasure-no-webhooks").toEqual(0);
      assert(
        !snap.targetVisitorTokenPresent,
        "post-erasure-no-visitor-tokens",
        "Visitor token leaked after erasure",
      );
      assert(
        !snap.targetSamlPresent && !snap.targetScimPresent && !snap.targetByoXPresent,
        "post-erasure-no-enterprise-configs",
        "SAML/SCIM/BYO-X config leaked after erasure",
      );
      assert(
        !snap.targetPublishJobIds.includes("pub_ws1_0"),
        "post-erasure-no-publish-jobs",
        `Initial scheduled publish job leaked after erasure: ${snap.targetPublishJobIds.join(", ")}`,
      );
      if (snap.erasureJob === null) {
        expect(snap.activeContinuationJobs, "post-erasure-no-continuation-jobs-left").toEqual([]);
      }
      expect(snap.targetDomainNonTombstoneKeys, "post-erasure-domain-events-purged").toEqual([]);
      assert(
        snap.targetStripeCanceled && snap.targetStripeDetached,
        "post-erasure-stripe-canceled-and-detached",
        "Stripe subscription or payment method was not cleaned up during erasure",
      );

      // External resources whose DB rows were wiped by deleteWorkspaceData MUST NOT be leaked!
      assert(
        !snap.targetS3Keys.includes(`workspaces/${TARGET_WS}/media/med_1/hero.png`),
        "post-erasure-no-initial-s3-media-leaked",
        `Initial S3 media object leaked after erasure: ${snap.targetS3Keys.join(", ")}`,
      );
      for (const [assetId, objectKey] of Object.entries(world.state.racedAssets)) {
        if (!snap.targetMediaAssetIds.includes(assetId)) {
          assert(
            !snap.targetS3Keys.includes(objectKey),
            "post-erasure-no-raced-s3-media-leaked",
            `Raced S3 media object ${objectKey} was orphaned after DB row ${assetId} was purged`,
          );
        }
      }

      assert(
        snap.targetSsoProviders.length === 0,
        "post-erasure-no-sso-providers-leaked",
        `Better Auth SSO providers leaked after erasure: ${snap.targetSsoProviders.join(", ")}`,
      );
      assert(
        !snap.targetOAuthClients.includes("client_ws1_1"),
        "post-erasure-no-initial-oauth-client-leaked",
        `Initial Better Auth OAuth client leaked after erasure: ${snap.targetOAuthClients.join(", ")}`,
      );
      for (const [clientId] of Object.entries(world.state.racedOAuthClients)) {
        if (!snap.targetOAuthApps.includes(clientId)) {
          assert(
            !snap.targetOAuthClients.includes(clientId),
            "post-erasure-no-raced-oauth-client-leaked",
            `Raced Better Auth OAuth client ${clientId} stayed active after DB row was purged`,
          );
        }
      }

      assert(
        snap.posthogErasures.includes(OWNER_USER) && snap.posthogErasures.includes(MEMBER_USER),
        "post-erasure-initial-members-erased-in-posthog",
        `Expected ${OWNER_USER} & ${MEMBER_USER} in PostHog erasures, got ${snap.posthogErasures.join(", ")}`,
      );
      for (const racedUserId of world.state.racedMembers) {
        if (!snap.targetMembers.includes(racedUserId)) {
          assert(
            snap.posthogErasures.includes(racedUserId),
            "post-erasure-raced-member-erased-in-posthog",
            `Raced member ${racedUserId} was purged from OperationalStore without being erased in PostHog`,
          );
        }
      }
    }
  },
  choices(world): Choice<Act>[] {
    const snap = world.snapshots.worker;
    const anyFault =
      snap.activeFaults.auth ||
      snap.activeFaults.crashAfterClaim ||
      snap.activeFaults.media ||
      snap.activeFaults.posthog ||
      snap.activeFaults.sql ||
      snap.activeFaults.userCleanup;

    const list: Choice<Act>[] = [
      choice<Act>({ op: "tickErasure", worker: "w1" }, 3),
      choice<Act>({ op: "tickErasure", worker: "w2" }, 3),
      choice<Act>({ op: "tickUserCleanup", worker: "u1" }, 2),
      choice<Act>({ op: "tickUserCleanup", worker: "u2" }, 2),
      choice<Act>({ deltaMs: RETRY_BACKOFF_ADVANCE_MS, op: "advanceClock" }, 2),
      choice<Act>({ deltaMs: LEASE_EXPIRY_ADVANCE_MS, op: "advanceClock" }, 2),
    ];

    if (!world.state.erasureSucceededEver) {
      list.push(choice<Act>({ op: "triggerPurge", worker: "p1" }, 2));
      list.push(choice<Act>({ op: "triggerPurge", worker: "p2" }, 1));
      if (snap.erasureJob === null) {
        list.push(choice<Act>({ maxAttempts: 2, op: "enqueueErasure" }, 3));
      }
      list.push(choice<Act>({ op: "raceInFlightAsset", seq: world.state.nextRaceSeq }, 2));
      list.push(choice<Act>({ op: "raceInFlightMember", seq: world.state.nextRaceSeq }, 2));
      list.push(choice<Act>({ op: "raceInFlightOAuthApp", seq: world.state.nextRaceSeq }, 2));
      list.push(choice<Act>({ op: "raceInFlightPublishJob", seq: world.state.nextRaceSeq }, 2));
    }

    if (anyFault) {
      list.push(choice<Act>({ op: "recoverAllFaults" }, 4));
    } else {
      list.push(choice<Act>({ enabled: true, op: "setFault", target: "media" }, 2));
      list.push(choice<Act>({ enabled: true, op: "setFault", target: "auth" }, 1));
      list.push(choice<Act>({ enabled: true, op: "setFault", target: "sql" }, 1));
      list.push(choice<Act>({ enabled: true, op: "setFault", target: "posthog" }, 2));
      list.push(choice<Act>({ enabled: true, op: "setFault", target: "userCleanup" }, 1));
      if (!world.state.erasureSucceededEver) {
        list.push(choice<Act>({ enabled: true, op: "setFault", target: "crashAfterClaim" }, 2));
      }
    }

    return list;
  },
  concurrency: 3,
  hosts: { worker: erasureHost },
  id: "erasure-worker-concurrency-and-cascade",
  maxSteps: 16,
  reply(world, _sent, rawReply) {
    const maybeReply = Schema.decodeUnknownOption(ReplySchema)(rawReply);
    if (Option.isNone(maybeReply)) {
      return;
    }

    const reply = maybeReply.value;
    if (reply.kind === "purge") {
      if (reply.purged) {
        world.state.erasureSucceededEver = true;
      } else {
        world.state.purgeFailureCount += 1;
      }
      return;
    }

    if (reply.kind === "erasureTick") {
      if (reply.erasedWorkspaces > 0) {
        world.state.erasureSucceededEver = true;
        world.state.erasureTickSuccessCount += reply.erasedWorkspaces;
        world.state.roundErasureTickSuccesses += reply.erasedWorkspaces;
      }
      if (reply.failedErasures > 0) {
        world.state.roundErasureTickFails += reply.failedErasures;
      }
      return;
    }

    if (reply.kind === "userCleanupTick" && reply.cleanedUsers > 0) {
      world.state.userCleanupReportedCount += reply.cleanedUsers;
      return;
    }

    if (reply.kind === "raced" && reply.created) {
      if (reply.resource === "asset") {
        world.state.racedAssets[reply.id] = `workspaces/${TARGET_WS}/media/${reply.id}/upload.png`;
      } else if (reply.resource === "member") {
        if (!world.state.racedMembers.includes(reply.id)) {
          world.state.racedMembers.push(reply.id);
        }
      } else if (reply.resource === "oauthApp") {
        world.state.racedOAuthClients[reply.id] = reply.id;
      }
    }
  },
  state: () => ({
    erasureEnqueueCount: 0,
    erasureSucceededEver: false,
    erasureTickSuccessCount: 0,
    lastStep: 0,
    nextRaceSeq: 1,
    purgeFailureCount: 0,
    racedAssets: {},
    racedMembers: [],
    racedOAuthClients: {},
    roundErasureTickFails: 0,
    roundErasureTickSuccesses: 0,
    userCleanupReportedCount: 0,
  }),
});
