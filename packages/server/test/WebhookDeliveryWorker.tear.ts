import type { Choice } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { signStandardWebhook } from "../src/adapters/Registry.ts";
import { encryptSecret } from "../src/auth/TokenVault.ts";
import { ServerConfig, ServerConfigTest } from "../src/config/ServerConfig.ts";
import type {
  DeveloperLogRecord,
  ScheduledJobRecord,
  WebhookDeliveryRecord,
} from "../src/db/OperationalStore.ts";
import {
  FINAL_ATTEMPT_LEASE_EXPIRED_ERROR,
  OperationalStore,
  OperationalStoreMemory,
} from "../src/db/OperationalStore.ts";
import type { FakeHttpReply, PublicHttp } from "../src/outbound/PublicHttp.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { WebhookDeliveryPayloadSchema } from "../src/workers/PostDispatchWorker.ts";
import type { WebhookDeliveryRunSummary } from "../src/workers/WebhookDeliveryWorker.ts";
import {
  WEBHOOK_RETRY_BACKOFF_SECONDS,
  runWebhookDeliveryOnce,
} from "../src/workers/WebhookDeliveryWorker.ts";

const WORKSPACE_ID = "ws_wh_tear";
const BASE_TIME_MS = 1_700_000_000_000;
const JOB_LEASE_MS = 5 * 60 * 1000;
const BUG_NON_ATOMIC_CLAIM = "non-atomic-claim-overlap";

type EndpointId = "ep_alpha" | "ep_beta";
type EndpointBehavior = "ok" | "serverError" | "timeout";
type EnqueueKind = "normal" | "ssrf" | "malformed" | "deletedEndpoint";
type SecretVersion = 1 | 2 | 3;

const ENDPOINT_CONFIG: Readonly<
  Record<
    EndpointId,
    {
      readonly secrets: readonly [string, string, string];
      readonly url: string;
    }
  >
> = {
  ep_alpha: {
    secrets: [
      "whsec_YWxwaGFfc2VjcmV0X3Yx",
      "whsec_YWxwaGFfc2VjcmV0X3Yy",
      "whsec_YWxwaGFfc2VjcmV0X3Yz",
    ],
    url: "https://hooks.alpha.example/peal",
  },
  ep_beta: {
    secrets: [
      "whsec_YmV0YV9zZWNyZXRfdjE=",
      "whsec_YmV0YV9zZWNyZXRfdjI=",
      "whsec_YmV0YV9zZWNyZXRfdjM=",
    ],
    url: "https://hooks.beta.example/peal",
  },
};

const computeExpectedBackoffMs = (attempt: number): number => {
  const index = Math.min(WEBHOOK_RETRY_BACKOFF_SECONDS.length - 1, Math.max(0, attempt - 1));
  return (WEBHOOK_RETRY_BACKOFF_SECONDS[index] ?? 54_000) * 1000;
};

const decodeRequestBody = (request: HttpClientRequest.HttpClientRequest): string =>
  request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";

const secretForVersion = (endpointId: EndpointId, version: SecretVersion): string => {
  const [v1, v2, v3] = ENDPOINT_CONFIG[endpointId].secrets;
  if (version === 1) {
    return v1;
  }
  if (version === 2) {
    return v2;
  }

  return v3;
};

type Act =
  | {
      readonly endpointId: EndpointId;
      readonly jobId: string;
      readonly kind: EnqueueKind;
      readonly maxAttempts: number;
      readonly op: "enqueue";
    }
  | { readonly op: "tick"; readonly worker: "w1" | "w2" }
  | { readonly op: "startHeldTick" }
  | {
      readonly callId: string;
      readonly op: "resolveHeldCall";
      readonly outcome: EndpointBehavior;
    }
  | { readonly deltaMs: number; readonly op: "advanceClock" }
  | { readonly endpointId: EndpointId; readonly op: "revokeEndpoint" }
  | {
      readonly endpointId: EndpointId;
      readonly nextVersion: 2 | 3;
      readonly op: "rotateSecret";
    }
  | {
      readonly behavior: EndpointBehavior;
      readonly endpointId: EndpointId;
      readonly op: "setEndpointBehavior";
    };

const RunSummarySchema = Schema.Struct({
  delivered: Schema.Int,
  failed: Schema.Int,
  retried: Schema.Int,
});

const ReplySchema = Schema.Union([
  Schema.Struct({
    endpointId: Schema.String,
    jobId: Schema.String,
    kind: Schema.Literal("enqueued"),
  }),
  Schema.Struct({
    kind: Schema.Literal("tickDone"),
    summary: RunSummarySchema,
    worker: Schema.String,
  }),
  Schema.Struct({
    attempt: Schema.Int,
    callId: Schema.String,
    endpointId: Schema.String,
    jobId: Schema.String,
    kind: Schema.Literal("heldStarted"),
  }),
  Schema.Struct({
    callId: Schema.String,
    kind: Schema.Literal("heldResolved"),
    summary: RunSummarySchema,
  }),
  Schema.Struct({
    callId: Schema.String,
    kind: Schema.Literal("heldAlreadyResolved"),
  }),
  Schema.Struct({
    kind: Schema.Literal("clockAdvanced"),
    nowMs: Schema.Finite,
  }),
  Schema.Struct({
    endpointId: Schema.String,
    kind: Schema.Literal("endpointRevoked"),
  }),
  Schema.Struct({
    endpointId: Schema.String,
    kind: Schema.Literal("secretRotated"),
    rotated: Schema.Boolean,
    version: Schema.Int,
  }),
  Schema.Struct({
    behavior: Schema.String,
    endpointId: Schema.String,
    kind: Schema.Literal("behaviorSet"),
  }),
]);

interface ClaimEvent {
  readonly attempt: number;
  readonly claimedAtMs: number;
  readonly jobId: string;
  readonly leaseExpiresAtMs: number;
  readonly reclaimedFromRunning: boolean;
  readonly scheduledRunAtMsBeforeClaim: number;
}

interface WireDeliveryCapture {
  readonly attempt: number;
  readonly bodyMatchesExpected: boolean;
  readonly contentType: string;
  readonly endpointId: EndpointId;
  readonly headersWellFormed: boolean;
  readonly jobId: string;
  readonly matchedOtherEndpointSecret: boolean;
  readonly matchedRawCiphertext: boolean;
  readonly matchedSecretVersion: SecretVersion | null;
  readonly method: string;
  readonly receivedAtMs: number;
  readonly signatureHeader: string;
  readonly timestampMatchesClock: boolean;
  readonly url: string;
  readonly wireKey: string;
}

interface HeldCallEntry {
  readonly attempt: number;
  readonly callId: string;
  readonly endpointId: EndpointId;
  fiber: Fiber.Fiber<WebhookDeliveryRunSummary> | null;
  readonly jobId: string;
  readonly releaseDeferred: Deferred.Deferred<EndpointBehavior>;
  /** Jobs the same run ended before this call, which it reports only once it ends itself. */
  readonly settledBefore: number;
}

interface JobMeta {
  readonly endpointId: EndpointId;
  readonly expectedBody: string;
  readonly kind: EnqueueKind;
  readonly maxAttempts: number;
}

interface JobSnap {
  readonly attempts: number;
  readonly id: string;
  readonly lastError: string | null;
  readonly maxAttempts: number;
  readonly runAtMs: number;
  readonly status: ScheduledJobRecord["status"];
}

interface HeldCallSnap {
  readonly attempt: number;
  readonly callId: string;
  readonly endpointId: EndpointId;
  readonly jobId: string;
  readonly settledBefore: number;
}

interface Snap {
  readonly claimEvents: readonly ClaimEvent[];
  readonly developerLogs: readonly DeveloperLogRecord[];
  readonly endpointBehaviors: Readonly<Record<EndpointId, EndpointBehavior>>;
  readonly heldCalls: readonly HeldCallSnap[];
  readonly jobs: readonly JobSnap[];
  readonly nowMs: number;
  readonly recordedDeliveries: readonly WebhookDeliveryRecord[];
  readonly revokedEndpoints: readonly EndpointId[];
  readonly secretVersions: Readonly<Record<EndpointId, SecretVersion>>;
  readonly wireDeliveries: readonly WireDeliveryCapture[];
}

interface EnqueuedJobRecord {
  readonly endpointId: EndpointId;
  readonly kind: EnqueueKind;
  readonly maxAttempts: number;
}

interface State {
  readonly completedJobs: string[];
  enqueuedDeleted: boolean;
  readonly enqueuedJobs: Record<string, EnqueuedJobRecord>;
  enqueuedMalformed: boolean;
  enqueuedSsrf: boolean;
  readonly failedJobs: string[];
  lastStep: number;
  nextJob: number;
  readonly revokedEndpoints: EndpointId[];
  readonly secretVersion: Record<EndpointId, SecretVersion>;
  readonly seenWireKeys: string[];
  readonly settledCompletedJobs: string[];
  readonly settledFailedJobs: string[];
  readonly settledRevokedEndpoints: EndpointId[];
  readonly settledSecretVersion: Record<EndpointId, SecretVersion>;
  totalCompletedSummaryCount: number;
  readonly wireKeysBeforeStep: string[];
}

interface VirtualClockController {
  readonly advance: (deltaMs: number) => number;
  readonly clock: Clock.Clock;
  readonly now: () => number;
}

const makeVirtualClock = (initialMs: number): VirtualClockController => {
  let currentMs = initialMs;

  const clock: Clock.Clock = {
    currentTimeMillis: Effect.sync(() => currentMs),
    currentTimeMillisUnsafe: () => currentMs,
    currentTimeNanos: Effect.sync(() => BigInt(currentMs) * 1_000_000n),
    currentTimeNanosUnsafe: () => BigInt(currentMs) * 1_000_000n,
    monotonicTimeNanos: Effect.sync(() => BigInt(currentMs - initialMs) * 1_000_000n),
    monotonicTimeNanosUnsafe: () => BigInt(currentMs - initialMs) * 1_000_000n,
    sleep: () => Effect.never,
  };

  return {
    advance: (deltaMs: number) => {
      currentMs += deltaMs;

      return currentMs;
    },
    clock,
    now: () => currentMs,
  };
};

interface WorkerApp {
  readonly activeAttemptByJob: Map<string, number>;
  readonly bug: string | undefined;
  readonly claimEvents: ClaimEvent[];
  readonly clock: VirtualClockController;
  readonly developerLogs: DeveloperLogRecord[];
  readonly encryptedSecrets: Record<EndpointId, readonly [string, string, string]>;
  readonly endpointBehaviors: Record<EndpointId, EndpointBehavior>;
  readonly heldCalls: Map<string, HeldCallEntry>;
  readonly jobMeta: Map<string, JobMeta>;
  readonly jobsSnap: Map<string, JobSnap>;
  readonly knownJobIds: Set<string>;
  readonly recordedDeliveries: WebhookDeliveryRecord[];
  readonly revokedEndpoints: Set<EndpointId>;
  readonly runtime: ManagedRuntime.ManagedRuntime<
    OperationalStore | PublicHttp | ServerConfig,
    never
  >;
  readonly secretVersions: Record<EndpointId, SecretVersion>;
  readonly wireDeliveries: WireDeliveryCapture[];
}

const findEndpointByUrl = (url: string): EndpointId | null => {
  if (url === ENDPOINT_CONFIG.ep_alpha.url) {
    return "ep_alpha";
  }
  if (url === ENDPOINT_CONFIG.ep_beta.url) {
    return "ep_beta";
  }

  return null;
};

const otherEndpoint = (endpointId: EndpointId): EndpointId =>
  endpointId === "ep_alpha" ? "ep_beta" : "ep_alpha";

const verifyWireRequest = (
  app: WorkerApp,
  request: HttpClientRequest.HttpClientRequest,
): Effect.Effect<WireDeliveryCapture> =>
  Effect.gen(function* () {
    const nowMs = app.clock.now();
    const jobId = request.headers["webhook-id"] ?? "";
    const timestampHeader = request.headers["webhook-timestamp"] ?? "";
    const signatureHeader = request.headers["webhook-signature"] ?? "";
    const contentType = request.headers["content-type"] ?? "";
    const body = decodeRequestBody(request);
    const meta = app.jobMeta.get(jobId);
    const endpointId = meta?.endpointId ?? findEndpointByUrl(request.url) ?? "ep_alpha";
    const attempt = app.activeAttemptByJob.get(jobId) ?? 1;
    const expectedTimestamp = String(Math.floor(nowMs / 1000));
    const parsedTs = Number.parseInt(timestampHeader, 10);
    const tsForVerify = Number.isFinite(parsedTs) ? parsedTs : Math.floor(nowMs / 1000);

    const [sigV1, sigV2, sigV3, sigOtherV1, sigCiphertext] = yield* Effect.all(
      [
        signStandardWebhook({
          body,
          eventId: jobId,
          secret: secretForVersion(endpointId, 1),
          timestampSeconds: tsForVerify,
        }).pipe(Effect.orElseSucceed(() => "")),
        signStandardWebhook({
          body,
          eventId: jobId,
          secret: secretForVersion(endpointId, 2),
          timestampSeconds: tsForVerify,
        }).pipe(Effect.orElseSucceed(() => "")),
        signStandardWebhook({
          body,
          eventId: jobId,
          secret: secretForVersion(endpointId, 3),
          timestampSeconds: tsForVerify,
        }).pipe(Effect.orElseSucceed(() => "")),
        signStandardWebhook({
          body,
          eventId: jobId,
          secret: secretForVersion(otherEndpoint(endpointId), 1),
          timestampSeconds: tsForVerify,
        }).pipe(Effect.orElseSucceed(() => "")),
        signStandardWebhook({
          body,
          eventId: jobId,
          secret:
            app.encryptedSecrets[endpointId][app.secretVersions[endpointId] - 1] ?? "invalid_ct",
          timestampSeconds: tsForVerify,
        }).pipe(Effect.orElseSucceed(() => "")),
      ],
      { concurrency: 5 },
    );

    let matchedSecretVersion: SecretVersion | null = null;
    if (signatureHeader === sigV1) {
      matchedSecretVersion = 1;
    } else if (signatureHeader === sigV2) {
      matchedSecretVersion = 2;
    } else if (signatureHeader === sigV3) {
      matchedSecretVersion = 3;
    }

    const baseKey = `${jobId}@a${String(attempt)}`;
    let dupCount = 0;
    for (const existing of app.wireDeliveries) {
      if (existing.jobId === jobId && existing.attempt === attempt) {
        dupCount += 1;
      }
    }
    const wireKey = dupCount === 0 ? baseKey : `${baseKey}#dup${String(dupCount)}`;

    const capture: WireDeliveryCapture = {
      attempt,
      bodyMatchesExpected: meta !== undefined && body === meta.expectedBody,
      contentType,
      endpointId,
      headersWellFormed:
        request.method === "POST" &&
        contentType === "application/json" &&
        jobId.length > 0 &&
        signatureHeader.startsWith("v1,"),
      jobId,
      matchedOtherEndpointSecret: signatureHeader.length > 0 && signatureHeader === sigOtherV1,
      matchedRawCiphertext: signatureHeader.length > 0 && signatureHeader === sigCiphertext,
      matchedSecretVersion,
      method: request.method,
      receivedAtMs: nowMs,
      signatureHeader,
      timestampMatchesClock: timestampHeader === expectedTimestamp,
      url: request.url,
      wireKey,
    };

    app.wireDeliveries.push(capture);

    return capture;
  });

const respondForBehavior = (
  request: HttpClientRequest.HttpClientRequest,
  behavior: EndpointBehavior,
): Effect.Effect<FakeHttpReply, HttpClientError.HttpClientError> => {
  if (behavior === "ok") {
    return Effect.succeed({
      body: '{"received":true}',
      headers: { "content-type": "application/json" },
      status: 200,
    });
  }

  if (behavior === "serverError") {
    return Effect.succeed({
      body: '{"error":"upstream unavailable"}',
      headers: { "content-type": "application/json" },
      status: 503,
    });
  }

  return Effect.fail(
    new HttpClientError.HttpClientError({
      reason: new HttpClientError.TransportError({
        description: "Outbound request timed out after 15000ms",
        request,
      }),
    }),
  );
};

const makeImmediatePublicHttpLayer = (getApp: () => WorkerApp): Layer.Layer<PublicHttp> =>
  PublicHttpFake((request) =>
    Effect.gen(function* () {
      const app = getApp();
      const capture = yield* verifyWireRequest(app, request);
      const behavior = app.endpointBehaviors[capture.endpointId];
      const reply = yield* respondForBehavior(request, behavior);

      return reply;
    }),
  );

/** Holds the first call of a run. The run goes on with the next due job once that call is answered. */
const makeHeldPublicHttpLayer = (
  app: WorkerApp,
  reachedDeferred: Deferred.Deferred<string>,
  claimedByRun: () => number,
): Layer.Layer<PublicHttp> =>
  PublicHttpFake((request) =>
    Effect.gen(function* () {
      const capture = yield* verifyWireRequest(app, request);
      if (yield* Deferred.isDone(reachedDeferred)) {
        return yield* respondForBehavior(request, app.endpointBehaviors[capture.endpointId]);
      }
      const releaseDeferred = yield* Deferred.make<EndpointBehavior>();
      const callId = capture.wireKey;

      app.heldCalls.set(callId, {
        attempt: capture.attempt,
        callId,
        endpointId: capture.endpointId,
        fiber: null,
        jobId: capture.jobId,
        releaseDeferred,
        settledBefore: claimedByRun() - 1,
      });

      yield* Deferred.succeed(reachedDeferred, callId);
      const outcome = yield* Deferred.await(releaseDeferred);
      const reply = yield* respondForBehavior(request, outcome);

      return reply;
    }),
  );

const makeInstrumentedStoreLayer = (
  getApp: () => WorkerApp,
  bug: string | undefined,
): Layer.Layer<OperationalStore> =>
  Layer.effect(
    OperationalStore,
    Effect.gen(function* () {
      const inner = yield* OperationalStore;

      return {
        ...inner,
        claimDueJobs: (kind, { limit = 20, leaseMs = JOB_LEASE_MS, share } = {}) =>
          Effect.gen(function* () {
            const app = getApp();
            const nowMs = app.clock.now();

            const preClaimJobs = new Map<string, ScheduledJobRecord>();
            for (const id of app.knownJobIds) {
              const current = yield* inner.getJob(id);
              if (current !== null) {
                preClaimJobs.set(id, current);
              }
            }

            if (bug === BUG_NON_ATOMIC_CLAIM && kind === "webhookDelivery") {
              const pendingDue: ScheduledJobRecord[] = [];
              for (const job of preClaimJobs.values()) {
                if (job.kind === kind && job.status === "pending" && job.runAtMs <= nowMs) {
                  pendingDue.push(job);
                }
              }
              pendingDue.sort((left, right) =>
                left.runAtMs !== right.runAtMs
                  ? left.runAtMs - right.runAtMs
                  : left.id.localeCompare(right.id),
              );

              // Simulates a non-locking SELECT followed by async work before UPDATE/claim.
              yield* Effect.yieldNow;

              const actualClaimed = yield* inner.claimDueJobs(kind, { limit, leaseMs, share });
              const claimed =
                actualClaimed.length > 0
                  ? actualClaimed
                  : pendingDue.slice(0, limit).map((job) => ({
                      ...job,
                      attempts: job.attempts + 1,
                      status: "running" as const,
                    }));

              for (const job of claimed) {
                const before = preClaimJobs.get(job.id);
                app.activeAttemptByJob.set(job.id, job.attempts);
                app.claimEvents.push({
                  attempt: job.attempts,
                  claimedAtMs: nowMs,
                  jobId: job.id,
                  leaseExpiresAtMs: nowMs + leaseMs,
                  reclaimedFromRunning: before?.status === "running",
                  scheduledRunAtMsBeforeClaim: before?.runAtMs ?? job.runAtMs,
                });
              }

              return claimed;
            }

            const claimed = yield* inner.claimDueJobs(kind, { limit, leaseMs, share });
            for (const job of claimed) {
              const before = preClaimJobs.get(job.id);
              app.activeAttemptByJob.set(job.id, job.attempts);
              app.claimEvents.push({
                attempt: job.attempts,
                claimedAtMs: nowMs,
                jobId: job.id,
                leaseExpiresAtMs: nowMs + leaseMs,
                reclaimedFromRunning: before?.status === "running",
                scheduledRunAtMsBeforeClaim: before?.runAtMs ?? job.runAtMs,
              });
            }

            return claimed;
          }),
        recordWebhookDelivery: (record) =>
          Effect.gen(function* () {
            const app = getApp();
            app.recordedDeliveries.push(record);
            yield* inner.recordWebhookDelivery(record);
          }),
      };
    }),
  ).pipe(Layer.provide(OperationalStoreMemory));

const refreshSnapshot = (app: WorkerApp): Effect.Effect<void, never, OperationalStore> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;

    const nextJobs = new Map<string, JobSnap>();
    for (const id of app.knownJobIds) {
      const current = yield* store.getJob(id).pipe(Effect.orElseSucceed(() => null));
      if (current === null) {
        continue;
      }
      nextJobs.set(id, {
        attempts: current.attempts,
        id: current.id,
        lastError: current.lastError,
        maxAttempts: current.maxAttempts,
        runAtMs: current.runAtMs,
        status: current.status,
      });
    }

    app.jobsSnap.clear();
    for (const [id, snap] of nextJobs) {
      app.jobsSnap.set(id, snap);
    }

    const logs = yield* store
      .listDeveloperLogs(WORKSPACE_ID, 500)
      .pipe(Effect.orElseSucceed(() => []));
    app.developerLogs.length = 0;
    for (const log of logs) {
      app.developerLogs.push(log);
    }
  });

const buildWebhookPayloadJson = (input: {
  readonly endpointId: EndpointId;
  readonly jobId: string;
  readonly kind: EnqueueKind;
  readonly nowMs: number;
}): Effect.Effect<{ readonly expectedBody: string; readonly payloadJson: string }> =>
  Effect.gen(function* () {
    if (input.kind === "malformed") {
      return { expectedBody: "", payloadJson: "{not-valid-webhook-json" };
    }

    const expectedBody = JSON.stringify({
      data: { postId: `post_${input.jobId}`, workspaceId: WORKSPACE_ID },
      event_id: input.jobId,
      timestamp: Math.floor(input.nowMs / 1000),
      type: "post.published",
    });

    let endpointIdForPayload: string = input.endpointId;
    let endpointUrl = ENDPOINT_CONFIG[input.endpointId].url;

    if (input.kind === "ssrf") {
      endpointUrl = "http://169.254.169.254/latest/meta-data";
    } else if (input.kind === "deletedEndpoint") {
      endpointIdForPayload = "ep_deleted";
      endpointUrl = "https://hooks.deleted.example/peal";
    }

    const encoded = yield* Schema.encodeEffect(WebhookDeliveryPayloadSchema)({
      endpointId: endpointIdForPayload,
      endpointUrl,
      eventType: "post.published",
      payloadJson: expectedBody,
      secret: "",
      workspaceId: WORKSPACE_ID,
    }).pipe(Effect.orElseSucceed(() => "{}"));

    return { expectedBody, payloadJson: encoded };
  });

const sortByKey = <T>(items: readonly T[], keyOf: (item: T) => string): readonly T[] =>
  items.toSorted((left, right) => keyOf(left).localeCompare(keyOf(right)));

const webhookWorkerHost = host<WorkerApp, Act, typeof ReplySchema.Type, Snap>({
  act: async (app, action) => {
    if (action.op === "enqueue") {
      const nowMs = app.clock.now();
      app.knownJobIds.add(action.jobId);

      await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const built = yield* buildWebhookPayloadJson({
            endpointId: action.endpointId,
            jobId: action.jobId,
            kind: action.kind,
            nowMs,
          });
          if (!app.jobMeta.has(action.jobId)) {
            app.jobMeta.set(action.jobId, {
              endpointId: action.endpointId,
              expectedBody: built.expectedBody,
              kind: action.kind,
              maxAttempts: action.maxAttempts,
            });
          }
          yield* store
            .enqueueJob({
              fingerprint: null,
              id: action.jobId,
              kind: "webhookDelivery",
              maxAttempts: action.maxAttempts,
              payloadJson: built.payloadJson,
              runAtMs: nowMs,
              targetRef: action.kind === "deletedEndpoint" ? "ep_deleted" : action.endpointId,
              workspaceId: WORKSPACE_ID,
            })
            .pipe(Effect.ignore);
          yield* refreshSnapshot(app);
        }),
      );

      return { endpointId: action.endpointId, jobId: action.jobId, kind: "enqueued" };
    }

    if (action.op === "tick") {
      const summary = await app.runtime.runPromise(
        Effect.gen(function* () {
          const runSummary = yield* runWebhookDeliveryOnce(4);
          yield* refreshSnapshot(app);

          return runSummary;
        }),
      );

      return {
        kind: "tickDone",
        summary,
        worker: action.worker,
      };
    }

    if (action.op === "startHeldTick") {
      const outcome = await app.runtime.runPromise(
        Effect.gen(function* () {
          const reached = yield* Deferred.make<string>();
          const store = yield* OperationalStore;
          let claimed = 0;
          const countingStore: OperationalStore["Service"] = {
            ...store,
            claimDueJobs: (...args) =>
              store.claimDueJobs(...args).pipe(
                Effect.tap((jobs) =>
                  Effect.sync(() => {
                    claimed += jobs.length;
                  }),
                ),
              ),
          };
          const fiber = app.runtime.runFork(
            runWebhookDeliveryOnce(1).pipe(
              Effect.provide(makeHeldPublicHttpLayer(app, reached, () => claimed)),
              Effect.provideService(OperationalStore, countingStore),
              Effect.orDie,
            ),
          );

          const raceOutcome = yield* Effect.raceFirst(
            Deferred.await(reached).pipe(
              Effect.map((callId) => ({ callId, tag: "held" as const })),
            ),
            Fiber.await(fiber).pipe(Effect.map((exit) => ({ exit, tag: "done" as const }))),
          );

          if (raceOutcome.tag === "held") {
            const entry = app.heldCalls.get(raceOutcome.callId);
            if (entry !== undefined) {
              entry.fiber = fiber;
            }
            yield* refreshSnapshot(app);

            return {
              attempt: entry?.attempt ?? 1,
              callId: raceOutcome.callId,
              endpointId: entry?.endpointId ?? "ep_alpha",
              jobId: entry?.jobId ?? "",
              kind: "heldStarted" as const,
            };
          }

          const summary: WebhookDeliveryRunSummary =
            raceOutcome.exit._tag === "Success"
              ? raceOutcome.exit.value
              : { delivered: 0, failed: 0, quarantined: 0, retried: 0 };
          yield* refreshSnapshot(app);

          return {
            kind: "tickDone" as const,
            summary,
            worker: "held_immediate",
          };
        }),
      );

      return outcome;
    }

    if (action.op === "resolveHeldCall") {
      const entry = app.heldCalls.get(action.callId);
      if (entry === undefined) {
        return { callId: action.callId, kind: "heldAlreadyResolved" };
      }
      app.heldCalls.delete(action.callId);

      const summary = await app.runtime.runPromise(
        Effect.gen(function* () {
          yield* Deferred.succeed(entry.releaseDeferred, action.outcome);
          const exit = entry.fiber !== null ? yield* Fiber.await(entry.fiber) : null;
          yield* refreshSnapshot(app);

          if (exit !== null && exit._tag === "Success") {
            return exit.value;
          }

          return { delivered: 0, failed: 0, retried: 0 };
        }),
      );

      return { callId: action.callId, kind: "heldResolved", summary };
    }

    if (action.op === "advanceClock") {
      const nowMs = app.clock.advance(action.deltaMs);
      await app.runtime.runPromise(refreshSnapshot(app));

      return { kind: "clockAdvanced", nowMs };
    }

    if (action.op === "revokeEndpoint") {
      await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          yield* store.revokeWebhookEndpoint(WORKSPACE_ID, action.endpointId).pipe(Effect.ignore);
          app.revokedEndpoints.add(action.endpointId);
          yield* refreshSnapshot(app);
        }),
      );

      return { endpointId: action.endpointId, kind: "endpointRevoked" };
    }

    if (action.op === "rotateSecret") {
      const rotated = await app.runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* OperationalStore;
          const active = yield* store
            .listActiveWebhookEndpoints(WORKSPACE_ID)
            .pipe(Effect.orElseSucceed(() => []));
          const found = active.find((ep) => ep.id === action.endpointId);
          if (found === undefined) {
            return false;
          }

          const nextCiphertext =
            app.encryptedSecrets[action.endpointId][action.nextVersion - 1] ??
            found.secretCiphertext;

          yield* store
            .saveWebhookEndpoint({
              createdAtIso: found.createdAtIso,
              events: found.events,
              id: found.id,
              revoked: false,
              secretCiphertext: nextCiphertext,
              url: found.url,
              workspaceId: WORKSPACE_ID,
            })
            .pipe(Effect.ignore);

          app.secretVersions[action.endpointId] = action.nextVersion;
          yield* refreshSnapshot(app);

          return true;
        }),
      );

      return {
        endpointId: action.endpointId,
        kind: "secretRotated",
        rotated,
        version: app.secretVersions[action.endpointId],
      };
    }

    app.endpointBehaviors[action.endpointId] = action.behavior;

    return {
      behavior: action.behavior,
      endpointId: action.endpointId,
      kind: "behaviorSet",
    };
  },
  close: async (app) => {
    for (const entry of app.heldCalls.values()) {
      if (entry.fiber !== null) {
        await app.runtime.runPromise(Fiber.interrupt(entry.fiber));
      }
    }
    app.heldCalls.clear();
    await app.runtime.dispose();
  },
  observe: (app) => ({
    claimEvents: sortByKey(
      app.claimEvents,
      (ev) => `${ev.jobId}:${String(ev.attempt)}:${String(ev.claimedAtMs)}`,
    ),
    developerLogs: sortByKey(app.developerLogs, (log) => log.id),
    endpointBehaviors: {
      ep_alpha: app.endpointBehaviors.ep_alpha,
      ep_beta: app.endpointBehaviors.ep_beta,
    },
    heldCalls: sortByKey(
      Array.from(app.heldCalls.values()).map((entry) => ({
        attempt: entry.attempt,
        callId: entry.callId,
        endpointId: entry.endpointId,
        jobId: entry.jobId,
        settledBefore: entry.settledBefore,
      })),
      (call) => call.callId,
    ),
    jobs: sortByKey(Array.from(app.jobsSnap.values()), (job) => job.id),
    nowMs: app.clock.now(),
    recordedDeliveries: sortByKey(app.recordedDeliveries, (rec) => rec.id),
    revokedEndpoints: Array.from(app.revokedEndpoints).toSorted(),
    secretVersions: {
      ep_alpha: app.secretVersions.ep_alpha,
      ep_beta: app.secretVersions.ep_beta,
    },
    wireDeliveries: sortByKey(app.wireDeliveries, (wire) => wire.wireKey),
  }),
  open: async (context) => {
    const clock = makeVirtualClock(BASE_TIME_MS);
    const clockLayer = Layer.succeed(Clock.Clock, clock.clock);
    const configLayer = ServerConfigTest();

    let appRef: WorkerApp | undefined;
    const getApp = (): WorkerApp => {
      if (appRef === undefined) {
        throw new Error("WorkerApp accessed before initialization");
      }

      return appRef;
    };

    const storeLayer = makeInstrumentedStoreLayer(getApp, context.bug);
    const httpLayer = makeImmediatePublicHttpLayer(getApp);
    const fullLayer = Layer.mergeAll(configLayer, storeLayer, httpLayer).pipe(
      Layer.provideMerge(clockLayer),
    );
    const runtime = ManagedRuntime.make(fullLayer);

    const encrypted = await runtime.runPromise(
      Effect.gen(function* () {
        const config = yield* ServerConfig;
        const key = Redacted.value(config.encryptionKey);
        const [a1, a2, a3, b1, b2, b3] = yield* Effect.all(
          [
            encryptSecret(key, ENDPOINT_CONFIG.ep_alpha.secrets[0]),
            encryptSecret(key, ENDPOINT_CONFIG.ep_alpha.secrets[1]),
            encryptSecret(key, ENDPOINT_CONFIG.ep_alpha.secrets[2]),
            encryptSecret(key, ENDPOINT_CONFIG.ep_beta.secrets[0]),
            encryptSecret(key, ENDPOINT_CONFIG.ep_beta.secrets[1]),
            encryptSecret(key, ENDPOINT_CONFIG.ep_beta.secrets[2]),
          ],
          { concurrency: 6 },
        );

        const store = yield* OperationalStore;
        const createdAtIso = DateTime.formatIso(DateTime.makeUnsafe(BASE_TIME_MS));
        yield* store.saveWebhookEndpoint({
          createdAtIso,
          events: ["post.published"],
          id: "ep_alpha",
          revoked: false,
          secretCiphertext: a1,
          url: ENDPOINT_CONFIG.ep_alpha.url,
          workspaceId: WORKSPACE_ID,
        });
        yield* store.saveWebhookEndpoint({
          createdAtIso,
          events: ["post.published"],
          id: "ep_beta",
          revoked: false,
          secretCiphertext: b1,
          url: ENDPOINT_CONFIG.ep_beta.url,
          workspaceId: WORKSPACE_ID,
        });

        return {
          ep_alpha: [a1, a2, a3] as const,
          ep_beta: [b1, b2, b3] as const,
        };
      }),
    );

    const app: WorkerApp = {
      activeAttemptByJob: new Map(),
      bug: context.bug,
      claimEvents: [],
      clock,
      developerLogs: [],
      encryptedSecrets: encrypted,
      endpointBehaviors: { ep_alpha: "ok", ep_beta: "ok" },
      heldCalls: new Map(),
      jobMeta: new Map(),
      jobsSnap: new Map(),
      knownJobIds: new Set(),
      recordedDeliveries: [],
      revokedEndpoints: new Set(),
      runtime,
      secretVersions: { ep_alpha: 1, ep_beta: 1 },
      wireDeliveries: [],
    };
    appRef = app;

    return app;
  },
});

const promoteStepEpochIfNeeded = (state: State, step: number): void => {
  if (step === state.lastStep) {
    return;
  }

  state.lastStep = step;
  state.settledRevokedEndpoints.length = 0;
  for (const ep of state.revokedEndpoints) {
    state.settledRevokedEndpoints.push(ep);
  }

  state.settledSecretVersion.ep_alpha = state.secretVersion.ep_alpha;
  state.settledSecretVersion.ep_beta = state.secretVersion.ep_beta;

  state.settledCompletedJobs.length = 0;
  for (const jobId of state.completedJobs) {
    state.settledCompletedJobs.push(jobId);
  }

  state.settledFailedJobs.length = 0;
  for (const jobId of state.failedJobs) {
    state.settledFailedJobs.push(jobId);
  }

  state.wireKeysBeforeStep.length = 0;
  for (const key of state.seenWireKeys) {
    state.wireKeysBeforeStep.push(key);
  }
};

export default test<Act, State, { readonly worker: typeof webhookWorkerHost }>({
  act(world, action) {
    promoteStepEpochIfNeeded(world.state, world.step);

    if (action.op === "enqueue" && world.state.enqueuedJobs[action.jobId] === undefined) {
      world.state.enqueuedJobs[action.jobId] = {
        endpointId: action.endpointId,
        kind: action.kind,
        maxAttempts: action.maxAttempts,
      };
      world.state.nextJob += 1;
      if (action.kind === "ssrf") {
        world.state.enqueuedSsrf = true;
      } else if (action.kind === "malformed") {
        world.state.enqueuedMalformed = true;
      } else if (action.kind === "deletedEndpoint") {
        world.state.enqueuedDeleted = true;
      }
    }

    world.hosts.worker.send(action);
  },
  bug: BUG_NON_ATOMIC_CLAIM,
  check(world) {
    const snap = world.snapshots.worker;
    const wireBeforeStepSet = new Set(world.state.wireKeysBeforeStep);
    const settledRevokedSet = new Set(world.state.settledRevokedEndpoints);
    const settledCompletedSet = new Set(world.state.settledCompletedJobs);
    const settledFailedSet = new Set(world.state.settledFailedJobs);

    // 1. Global claim-to-outcome conservation law.
    const unreported = snap.heldCalls.reduce((sum, call) => sum + call.settledBefore + 1, 0);
    expect(
      world.state.totalCompletedSummaryCount + unreported,
      "claimed-jobs-conserved-across-outcomes",
    ).toEqual(snap.claimEvents.length);

    // 2. Job state partition & attempt ceiling invariants.
    const jobsById = new Map<string, JobSnap>();
    for (const job of snap.jobs) {
      assert(
        !jobsById.has(job.id),
        "unique-job-id-in-snapshot",
        `Duplicate job ${job.id} in snapshot`,
      );
      jobsById.set(job.id, job);

      assert(
        job.attempts <= job.maxAttempts,
        "attempts-within-max",
        `Job ${job.id} exceeded maxAttempts (${String(job.attempts)} > ${String(job.maxAttempts)})`,
      );

      const enqueuedMeta = world.state.enqueuedJobs[job.id];
      if (enqueuedMeta !== undefined && job.status === "failed") {
        if (enqueuedMeta.kind === "malformed") {
          expect(job.lastError, "malformed-payload-error-reason").toEqual(
            "Malformed webhookDelivery payload",
          );
        }
        if (enqueuedMeta.kind === "deletedEndpoint") {
          expect(job.lastError, "deleted-endpoint-error-reason").toEqual(
            "Webhook endpoint revoked or not found",
          );
        }
        if (enqueuedMeta.kind === "ssrf") {
          assert(
            job.attempts === 1,
            "ssrf-blocked-dead-letters-without-retry",
            `SSRF job ${job.id} retried instead of dead-lettering on attempt 1 (attempts=${String(job.attempts)})`,
          );
        }
      }
    }

    for (const completedId of world.state.settledCompletedJobs) {
      const current = jobsById.get(completedId);
      assert(
        current !== undefined && current.status === "completed",
        "completed-status-monotonic",
        `Completed job ${completedId} regressed to status=${String(current?.status)}`,
      );
    }

    for (const failedId of world.state.settledFailedJobs) {
      const current = jobsById.get(failedId);
      assert(
        current !== undefined && current.status === "failed",
        "dead-letter-status-monotonic",
        `Dead-lettered job ${failedId} regressed to status=${String(current?.status)}`,
      );
    }

    // 2. Claim exclusivity, lease expiry, and backoff scheduling invariants.
    const seenClaimPairs = new Set<string>();
    const claimsByJob = new Map<string, ClaimEvent[]>();
    for (const ev of snap.claimEvents) {
      const pairKey = `${ev.jobId}#${String(ev.attempt)}`;
      assert(
        !seenClaimPairs.has(pairKey),
        "unique-claim-per-job-attempt",
        `Job ${ev.jobId} attempt ${String(ev.attempt)} was claimed multiple times`,
      );
      seenClaimPairs.add(pairKey);

      const existingList = claimsByJob.get(ev.jobId);
      if (existingList !== undefined) {
        existingList.push(ev);
      } else {
        claimsByJob.set(ev.jobId, [ev]);
      }

      if (!ev.reclaimedFromRunning) {
        assert(
          ev.claimedAtMs >= ev.scheduledRunAtMsBeforeClaim,
          "no-premature-claim-before-backoff",
          `Job ${ev.jobId} attempt ${String(ev.attempt)} claimed at ${String(ev.claimedAtMs)} before scheduled runAtMs ${String(ev.scheduledRunAtMsBeforeClaim)}`,
        );
      }
    }

    for (const [jobId, events] of claimsByJob) {
      const ordered = events.toSorted((left, right) => left.attempt - right.attempt);
      for (let index = 1; index < ordered.length; index += 1) {
        const prev = ordered[index - 1];
        const current = ordered[index];
        if (prev === undefined || current === undefined) {
          continue;
        }
        assert(
          current.attempt > prev.attempt,
          "monotonic-claim-attempt",
          `Claim attempt did not advance for ${jobId}: ${String(current.attempt)} <= ${String(prev.attempt)}`,
        );
        if (current.reclaimedFromRunning) {
          assert(
            current.claimedAtMs >= prev.leaseExpiresAtMs,
            "exclusive-active-lease-claim",
            `Job ${jobId} was reclaimed while active lease had not expired (${String(current.claimedAtMs)} < ${String(prev.leaseExpiresAtMs)})`,
          );
        }
      }
    }

    // 3. Outbound wire delivery, HMAC signature, revocation, and secret-rotation invariants.
    const seenWirePairs = new Set<string>();
    for (const wire of snap.wireDeliveries) {
      const pairKey = `${wire.jobId}#${String(wire.attempt)}`;
      assert(
        !seenWirePairs.has(pairKey),
        "unique-wire-delivery-per-attempt",
        `Duplicate outbound HTTP delivery for ${wire.jobId} attempt ${String(wire.attempt)}`,
      );
      seenWirePairs.add(pairKey);

      assert(
        wire.headersWellFormed,
        "wire-headers-well-formed",
        `Malformed Standard Webhooks headers on ${wire.jobId} attempt ${String(wire.attempt)}`,
      );
      assert(
        wire.bodyMatchesExpected,
        "wire-body-matches-enqueued-payload",
        `Wire body mismatch for ${wire.jobId} attempt ${String(wire.attempt)}`,
      );
      assert(
        wire.timestampMatchesClock,
        "wire-timestamp-matches-clock",
        `Webhook timestamp header did not match deterministic clock on ${wire.jobId}`,
      );
      assert(
        !wire.matchedRawCiphertext,
        "wire-never-signed-with-ciphertext",
        `Webhook ${wire.jobId} was signed with raw ciphertext instead of decrypted secret`,
      );
      assert(
        !wire.matchedOtherEndpointSecret,
        "wire-never-signed-with-wrong-endpoint-secret",
        `Webhook ${wire.jobId} was signed with another endpoint's secret`,
      );
      assert(
        wire.matchedSecretVersion !== null,
        "wire-signature-valid-standard-webhook",
        `Invalid Standard Webhooks HMAC signature on ${wire.jobId} attempt ${String(wire.attempt)}`,
      );

      const enqueuedMeta = world.state.enqueuedJobs[wire.jobId];
      if (enqueuedMeta !== undefined) {
        assert(
          enqueuedMeta.kind !== "ssrf",
          "ssrf-blocked-never-reaches-wire",
          `SSRF job ${wire.jobId} bypassed PublicHttp guard and reached wire`,
        );
        assert(
          enqueuedMeta.kind !== "malformed",
          "malformed-payload-never-reaches-wire",
          `Malformed job ${wire.jobId} reached wire`,
        );
        assert(
          enqueuedMeta.kind !== "deletedEndpoint",
          "deleted-endpoint-never-reaches-wire",
          `Deleted-endpoint job ${wire.jobId} reached wire`,
        );
      }

      if (!wireBeforeStepSet.has(wire.wireKey)) {
        assert(
          !settledRevokedSet.has(wire.endpointId),
          "revoked-endpoint-no-post-revoke-wire-delivery",
          `Revoked endpoint ${wire.endpointId} received new wire delivery for ${wire.jobId} after revocation`,
        );
        assert(
          !settledCompletedSet.has(wire.jobId),
          "completed-job-never-redelivered",
          `Completed job ${wire.jobId} was delivered again on the wire`,
        );
        assert(
          !settledFailedSet.has(wire.jobId),
          "dead-letter-job-never-redelivered",
          `Dead-lettered job ${wire.jobId} was delivered again on the wire`,
        );

        const minAllowedVersion = world.state.settledSecretVersion[wire.endpointId];
        const maxAllowedVersion = world.state.secretVersion[wire.endpointId];
        assert(
          wire.matchedSecretVersion !== null &&
            wire.matchedSecretVersion >= minAllowedVersion &&
            wire.matchedSecretVersion <= maxAllowedVersion,
          "post-rotation-uses-new-secret",
          `Wire delivery for ${wire.jobId} on ${wire.endpointId} used secret v${String(wire.matchedSecretVersion)}, expected [${String(minAllowedVersion)}..${String(maxAllowedVersion)}]`,
        );
      }
    }

    // 4. Persisted webhook delivery records <-> developer logs 1-to-1 consistency & backoff verification.
    const deliveryIds = new Set<string>();
    const deliveriesByJob = new Map<string, WebhookDeliveryRecord[]>();
    const logsById = new Map<string, DeveloperLogRecord>();

    for (const log of snap.developerLogs) {
      assert(
        !logsById.has(log.id),
        "unique-developer-log-id",
        `Duplicate developer log id ${log.id}`,
      );
      logsById.set(log.id, log);
    }

    for (const rec of snap.recordedDeliveries) {
      assert(
        !deliveryIds.has(rec.id),
        "unique-delivery-record-id",
        `Duplicate webhook delivery record id ${rec.id}`,
      );
      deliveryIds.add(rec.id);

      const expectedLogId = `log_wh_${rec.eventId}_${String(rec.attempt)}`;
      const matchingLog = logsById.get(expectedLogId);
      assert(
        matchingLog !== undefined,
        "delivery-record-has-matching-developer-log",
        `Missing developer log ${expectedLogId} for delivery ${rec.id}`,
      );

      if (matchingLog !== undefined) {
        expect(matchingLog.kind, "developer-log-kind-webhook").toEqual("webhook");
        expect(matchingLog.method, "developer-log-method-post").toEqual("POST");
        expect(rec.statusCode, "delivery-and-log-status-match").toEqual(matchingLog.statusCode);
        assert(
          rec.latencyMs >= 1 && matchingLog.latencyMs >= 1,
          "delivery-latency-positive",
          `Non-positive latency on ${rec.id}: ${String(rec.latencyMs)}`,
        );
      }

      const status = rec.statusCode ?? 0;
      const isSuccess = status >= 200 && status < 300;
      if (isSuccess) {
        assert(
          rec.deliveredAtIso !== null && rec.lastError === null,
          "success-delivery-record-fields",
          `2xx delivery ${rec.id} missing deliveredAtIso or has non-null lastError`,
        );
      } else {
        assert(
          rec.deliveredAtIso === null && rec.lastError !== null,
          "failed-delivery-record-fields",
          `Non-2xx delivery ${rec.id} must have null deliveredAtIso and non-null lastError`,
        );
      }

      const list = deliveriesByJob.get(rec.eventId);
      if (list !== undefined) {
        list.push(rec);
      } else {
        deliveriesByJob.set(rec.eventId, [rec]);
      }
    }

    expect(snap.developerLogs.length, "delivery-and-log-counts-equal").toEqual(
      snap.recordedDeliveries.length,
    );

    // 5. Completed, pending-retry backoff, and dead-letter job postconditions.
    for (const job of snap.jobs) {
      const records = deliveriesByJob.get(job.id) ?? [];
      if (job.status === "completed") {
        const currentAttemptRec = records.find((rec) => rec.attempt === job.attempts);
        assert(
          currentAttemptRec !== undefined &&
            currentAttemptRec.statusCode !== null &&
            currentAttemptRec.statusCode >= 200 &&
            currentAttemptRec.statusCode < 300 &&
            currentAttemptRec.deliveredAtIso !== null,
          "completed-job-has-current-attempt-2xx",
          `Completed job ${job.id} (attempt ${String(job.attempts)}) lacks a 2xx delivery record for its current attempt (stale worker fencing violated)`,
        );
      }

      if (job.status === "failed") {
        assert(
          job.attempts >= 1,
          "dead-letter-job-was-claimed",
          `Failed job ${job.id} reached dead-letter with 0 attempts`,
        );
      }

      if (job.status === "pending" && job.attempts > 0) {
        const latestLog = logsById.get(`log_wh_${job.id}_${String(job.attempts)}`);
        if (latestLog !== undefined) {
          const finishedAtMs = DateTime.toEpochMillis(DateTime.makeUnsafe(latestLog.createdAtIso));
          const expectedRunAtMs = finishedAtMs + computeExpectedBackoffMs(job.attempts);
          expect(job.runAtMs, "transient-retry-respects-backoff-schedule").toEqual(expectedRunAtMs);
        }
      }

      if (job.status === "failed" && job.attempts === job.maxAttempts) {
        assert(
          job.lastError !== null &&
            (job.lastError === FINAL_ATTEMPT_LEASE_EXPIRED_ERROR || job.lastError.length > 0),
          "dead-letter-records-error-reason",
          `Dead-lettered job ${job.id} missing lastError`,
        );
      }

      const enqueuedMeta = world.state.enqueuedJobs[job.id];
      if (enqueuedMeta?.kind === "ssrf" && job.status === "failed") {
        const ssrfRec = records.find((rec) => rec.attempt === 1);
        assert(
          ssrfRec !== undefined && ssrfRec.statusCode === 403,
          "ssrf-dead-letter-records-403",
          `SSRF job ${job.id} did not persist 403 delivery record`,
        );
      }
    }
  },
  choices(world): Choice<Act>[] {
    const snap = world.snapshots.worker;
    const list: Choice<Act>[] = [];
    const totalJobs = Object.keys(world.state.enqueuedJobs).length;
    const nextIdx = world.state.nextJob;
    const nextMaxAttempts = nextIdx % 2 === 0 ? 2 : 3;

    if (totalJobs < 6) {
      list.push(
        choice<Act>(
          {
            endpointId: "ep_alpha",
            jobId: `wh_${String(nextIdx)}_alpha`,
            kind: "normal",
            maxAttempts: nextMaxAttempts,
            op: "enqueue",
          },
          3,
        ),
      );
      list.push(
        choice<Act>(
          {
            endpointId: "ep_beta",
            jobId: `wh_${String(nextIdx)}_beta`,
            kind: "normal",
            maxAttempts: nextMaxAttempts,
            op: "enqueue",
          },
          2,
        ),
      );
      if (!world.state.enqueuedSsrf) {
        list.push(
          choice<Act>(
            {
              endpointId: "ep_beta",
              jobId: `wh_${String(nextIdx)}_ssrf`,
              kind: "ssrf",
              maxAttempts: 3,
              op: "enqueue",
            },
            1,
          ),
        );
      }
      if (!world.state.enqueuedMalformed) {
        list.push(
          choice<Act>(
            {
              endpointId: "ep_beta",
              jobId: `wh_${String(nextIdx)}_malformed`,
              kind: "malformed",
              maxAttempts: 3,
              op: "enqueue",
            },
            1,
          ),
        );
      }
      if (!world.state.enqueuedDeleted) {
        list.push(
          choice<Act>(
            {
              endpointId: "ep_alpha",
              jobId: `wh_${String(nextIdx)}_deleted`,
              kind: "deletedEndpoint",
              maxAttempts: 3,
              op: "enqueue",
            },
            1,
          ),
        );
      }
    }

    list.push(choice<Act>({ op: "tick", worker: "w1" }, 3));
    list.push(choice<Act>({ op: "tick", worker: "w2" }, 3));

    if (snap.heldCalls.length < 2) {
      list.push(choice<Act>({ op: "startHeldTick" }, 3));
    }

    const firstHeld = snap.heldCalls[0];
    if (firstHeld !== undefined) {
      list.push(choice<Act>({ callId: firstHeld.callId, op: "resolveHeldCall", outcome: "ok" }, 2));
      list.push(
        choice<Act>({ callId: firstHeld.callId, op: "resolveHeldCall", outcome: "serverError" }, 2),
      );
      list.push(
        choice<Act>({ callId: firstHeld.callId, op: "resolveHeldCall", outcome: "timeout" }, 1),
      );
    }

    list.push(choice<Act>({ deltaMs: 2_000, op: "advanceClock" }, 1));
    list.push(choice<Act>({ deltaMs: 5_000, op: "advanceClock" }, 2));
    list.push(choice<Act>({ deltaMs: 30_000, op: "advanceClock" }, 2));
    list.push(choice<Act>({ deltaMs: 305_000, op: "advanceClock" }, 2));

    const alphaRevoked = snap.revokedEndpoints.includes("ep_alpha");
    if (!alphaRevoked && totalJobs > 0) {
      list.push(choice<Act>({ endpointId: "ep_alpha", op: "revokeEndpoint" }, 2));
    }

    const alphaVersion = snap.secretVersions.ep_alpha;
    if (!alphaRevoked && alphaVersion < 3) {
      list.push(
        choice<Act>(
          {
            endpointId: "ep_alpha",
            nextVersion: alphaVersion === 1 ? 2 : 3,
            op: "rotateSecret",
          },
          2,
        ),
      );
    }

    const betaVersion = snap.secretVersions.ep_beta;
    if (betaVersion < 3) {
      list.push(
        choice<Act>(
          {
            endpointId: "ep_beta",
            nextVersion: betaVersion === 1 ? 2 : 3,
            op: "rotateSecret",
          },
          2,
        ),
      );
    }

    const behaviors: readonly EndpointBehavior[] = ["ok", "serverError", "timeout"];
    for (const endpointId of ["ep_alpha", "ep_beta"] as const) {
      const currentBehavior = snap.endpointBehaviors[endpointId];
      for (const nextBehavior of behaviors) {
        if (nextBehavior !== currentBehavior) {
          list.push(
            choice<Act>({ behavior: nextBehavior, endpointId, op: "setEndpointBehavior" }, 1),
          );
        }
      }
    }

    return list;
  },
  concurrency: 2,
  hosts: { worker: webhookWorkerHost },
  id: "webhook-delivery-worker",
  maxSteps: 18,
  reply(world, _sent, rawReply) {
    const maybeReply = Schema.decodeUnknownOption(ReplySchema)(rawReply);
    if (Option.isNone(maybeReply)) {
      return;
    }

    const reply = maybeReply.value;

    if (reply.kind === "tickDone" || reply.kind === "heldResolved") {
      world.state.totalCompletedSummaryCount +=
        reply.summary.delivered + reply.summary.retried + reply.summary.failed;
    }

    if (reply.kind === "endpointRevoked") {
      const endpointId: EndpointId = reply.endpointId === "ep_alpha" ? "ep_alpha" : "ep_beta";
      if (!world.state.revokedEndpoints.includes(endpointId)) {
        world.state.revokedEndpoints.push(endpointId);
      }
    }

    if (reply.kind === "secretRotated" && reply.rotated) {
      const endpointId: EndpointId = reply.endpointId === "ep_alpha" ? "ep_alpha" : "ep_beta";
      let version: SecretVersion = 1;
      if (reply.version === 3) {
        version = 3;
      } else if (reply.version === 2) {
        version = 2;
      }
      world.state.secretVersion[endpointId] = version;
    }

    const snap = world.snapshots.worker;
    for (const job of snap.jobs) {
      if (job.status === "completed" && !world.state.completedJobs.includes(job.id)) {
        world.state.completedJobs.push(job.id);
      }
      if (job.status === "failed" && !world.state.failedJobs.includes(job.id)) {
        world.state.failedJobs.push(job.id);
      }
    }
    for (const wire of snap.wireDeliveries) {
      if (!world.state.seenWireKeys.includes(wire.wireKey)) {
        world.state.seenWireKeys.push(wire.wireKey);
      }
    }
  },
  state: () => ({
    completedJobs: [],
    enqueuedDeleted: false,
    enqueuedJobs: {},
    enqueuedMalformed: false,
    enqueuedSsrf: false,
    failedJobs: [],
    lastStep: 0,
    nextJob: 0,
    revokedEndpoints: [],
    secretVersion: { ep_alpha: 1, ep_beta: 1 },
    seenWireKeys: [],
    settledCompletedJobs: [],
    settledFailedJobs: [],
    settledRevokedEndpoints: [],
    settledSecretVersion: { ep_alpha: 1, ep_beta: 1 },
    totalCompletedSummaryCount: 0,
    wireKeysBeforeStep: [],
  }),
});
