import { PealApi, RecordTargetLiveVerification } from "@peal/domain";
import { PostId, PostTargetId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { SocialAdapterRegistry } from "../adapters/social/SocialAdapter.ts";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault, isPermanentVaultCredentialError } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { ScheduledJobRecord } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import type { WriterFencedError } from "../db/WriterFence.ts";
import { Mailer } from "../mail/Mailer.ts";
import { takeOwnerMail } from "../mail/UserMail.ts";
import { workspaceDisplayName } from "../mail/WorkspaceDisplayName.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import { LiveVerificationPayloadSchema } from "./PostDispatchWorker.ts";
import {
  catchAndWarnWorkerFailure,
  isolateWorkerItemDefect,
  orElseWarnUnlessFenced,
  orElseWarnWorkerFailure,
  warnWorkerFailure,
} from "./WorkerMetrics.ts";

export interface LiveVerificationRunSummary {
  readonly checked: number;
  readonly restrictedCount: number;
  readonly verifiedPublicCount: number;
}

const MAX_LIVE_VERIFICATION_BACKOFF_MS = 30 * 60 * 1000;

interface TargetVerificationLockEntry {
  readonly semaphore: Semaphore.Semaphore;
  waiters: number;
}

/**
 * Per-target commit locks scoped per `OperationalStore` runtime instance. Single-process only:
 * they serialize the domain write and job completion of fibers in one server, not across
 * replicas; the attempts fence below (`getJob` + fenced `completeJob`) is what keeps a reclaimed
 * job safe across processes, and runtime scoping prevents stale entries from leaking across
 * isolated test/server runtimes.
 */
const targetVerificationLocksByStore = new WeakMap<
  OperationalStore["Service"],
  Map<string, TargetVerificationLockEntry>
>();

const getTargetLocksForStore = (
  store: OperationalStore["Service"],
): Map<string, TargetVerificationLockEntry> => {
  let locks = targetVerificationLocksByStore.get(store);
  if (locks === undefined) {
    locks = new Map<string, TargetVerificationLockEntry>();
    targetVerificationLocksByStore.set(store, locks);
  }

  return locks;
};

const withLiveVerificationTargetLock = <A, E, R>(
  store: OperationalStore["Service"],
  targetKey: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> => {
  const locks = getTargetLocksForStore(store);

  return Effect.acquireUseRelease(
    Effect.sync(() => {
      let entry = locks.get(targetKey);
      if (entry === undefined) {
        entry = { semaphore: Semaphore.makeUnsafe(1), waiters: 0 };
        locks.set(targetKey, entry);
      }
      entry.waiters += 1;

      return entry;
    }),
    (entry) => entry.semaphore.withPermits(1)(effect),
    (entry) =>
      Effect.sync(() => {
        entry.waiters = Math.max(0, entry.waiters - 1);
        if (entry.waiters === 0 && locks.get(targetKey) === entry) {
          locks.delete(targetKey);
        }
      }),
  );
};

const completeVerificationJob = (
  store: OperationalStore["Service"],
  {
    job,
    message,
    workspaceId,
  }: {
    readonly job: Pick<ScheduledJobRecord, "attempts" | "id" | "workspaceId">;
    readonly message: string;
    readonly workspaceId: string;
  },
) =>
  store
    .completeJob({
      workspaceId: job.workspaceId,
      jobId: job.id,
      expectedAttempts: job.attempts,
    })
    .pipe(
      catchAndWarnWorkerFailure({
        entityId: job.id,
        message,
        operation: "complete_job",
        worker: "live-verification",
        workspaceId,
      }),
    );

const handlePendingLiveVerification = (input: {
  readonly headers: Headers.Headers;
  readonly job: Pick<ScheduledJobRecord, "attempts" | "id" | "maxAttempts" | "workspaceId">;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly platform: string;
  readonly postId: PostId;
  readonly reason: string | undefined;
  readonly store: OperationalStore["Service"];
  readonly targetId: PostTargetId;
  readonly targetIdRaw: string;
  readonly workspaceId: WorkspaceId;
  readonly workspaceIdRaw: string;
}): Effect.Effect<null> =>
  Effect.gen(function* () {
    if (input.job.attempts < input.job.maxAttempts) {
      const nowMs = yield* Clock.currentTimeMillis;
      const backoffMs = Math.min(
        60_000 * 2 ** Math.max(0, input.job.attempts - 1),
        MAX_LIVE_VERIFICATION_BACKOFF_MS,
      );
      yield* input.store
        .failJob({
          workspaceId: input.job.workspaceId,
          jobId: input.job.id,
          reason: input.reason ?? `${input.platform} post is still processing`,
          retryAtMs: nowMs + backoffMs,
          expectedAttempts: input.job.attempts,
        })
        .pipe(
          catchAndWarnWorkerFailure({
            entityId: input.job.id,
            message: "Failed to reschedule liveVerification job while platform is still processing",
            operation: "fail_job",
            worker: "live-verification",
            workspaceId: input.workspaceIdRaw,
          }),
        );
      return null;
    }

    yield* input.peal
      .RecordTargetLiveVerification(
        new RecordTargetLiveVerification({
          liveVerification: "unknown",
          postId: input.postId,
          targetId: input.targetId,
          workspaceId: input.workspaceId,
        }),
        { headers: input.headers },
      )
      .pipe(
        catchAndWarnWorkerFailure({
          entityId: input.targetIdRaw,
          message:
            "Failed to record unknown live verification status after processing retries exhausted",
          operation: "record_live_verification",
          worker: "live-verification",
          workspaceId: input.workspaceIdRaw,
        }),
      );
    yield* completeVerificationJob(input.store, {
      job: input.job,
      message: "Failed to complete liveVerification job after processing retries",
      workspaceId: input.workspaceIdRaw,
    });

    return null;
  });

const handleFailedLiveVerification = (input: {
  readonly failure: { readonly kind: string; readonly reason: string };
  readonly headers: Headers.Headers;
  readonly job: Pick<ScheduledJobRecord, "attempts" | "id" | "maxAttempts" | "workspaceId">;
  readonly peal: (typeof PealApi.Client)["Service"];
  readonly platform: string;
  readonly postId: PostId;
  readonly store: OperationalStore["Service"];
  readonly targetId: PostTargetId;
  readonly targetIdRaw: string;
  readonly workspaceId: WorkspaceId;
  readonly workspaceIdRaw: string;
}): Effect.Effect<null> =>
  Effect.gen(function* () {
    const isTransient =
      input.failure.kind === "rate_limited" ||
      input.failure.kind === "pre_publish_error" ||
      input.failure.kind === "network_error";
    yield* warnWorkerFailure({
      entityId: input.job.id,
      errorTag: input.failure.kind,
      message: `Live verification failed for ${input.platform} post`,
      operation: "verify_live",
      reason: input.failure.reason,
      worker: "live-verification",
      workspaceId: input.workspaceIdRaw,
    });
    if (isTransient && input.job.attempts < input.job.maxAttempts) {
      const nowMs = yield* Clock.currentTimeMillis;
      const backoffMs = Math.min(60_000 * input.job.attempts, MAX_LIVE_VERIFICATION_BACKOFF_MS);
      yield* input.store
        .failJob({
          workspaceId: input.job.workspaceId,
          jobId: input.job.id,
          reason: input.failure.reason,
          retryAtMs: nowMs + backoffMs,
          expectedAttempts: input.job.attempts,
        })
        .pipe(
          catchAndWarnWorkerFailure({
            entityId: input.job.id,
            message: "Failed to reschedule liveVerification job after transient error",
            operation: "fail_job",
            worker: "live-verification",
            workspaceId: input.workspaceIdRaw,
          }),
        );
      return null;
    }

    yield* input.peal
      .RecordTargetLiveVerification(
        new RecordTargetLiveVerification({
          liveVerification: "unknown",
          postId: input.postId,
          targetId: input.targetId,
          workspaceId: input.workspaceId,
        }),
        { headers: input.headers },
      )
      .pipe(
        catchAndWarnWorkerFailure({
          entityId: input.targetIdRaw,
          message: "Failed to record unknown live verification status",
          operation: "record_live_verification",
          worker: "live-verification",
          workspaceId: input.workspaceIdRaw,
        }),
      );
    yield* completeVerificationJob(input.store, {
      job: input.job,
      message: "Failed to complete liveVerification job",
      workspaceId: input.workspaceIdRaw,
    });

    return null;
  });

const isCancelledOrTargetDropped = (
  postsView: {
    readonly posts: Readonly<
      Record<
        string,
        {
          readonly status: string;
          readonly targets?: readonly { readonly targetId: string }[];
        }
      >
    >;
  } | null,
  { postId, targetId }: { readonly postId: string; readonly targetId: string },
): boolean => {
  const summary = postsView?.posts[postId];
  if (summary === undefined) {
    return false;
  }
  if (summary.status === "cancelled") {
    return true;
  }

  return (
    summary.targets !== undefined && !summary.targets.some((target) => target.targetId === targetId)
  );
};

/** What owners read about a post the network took but doesn't show as asked. */
const restrictedAlertOf = (
  reason: string | undefined,
  /** Missing when the post isn't in the list, as older ones may be. The mail then leaves it out. */
  previewText: string | undefined,
) => ({
  postPreview: previewText ?? "",
  reason:
    reason ?? "The network accepted this post, but it's private or restricted on your profile.",
});

/**
 * 5-minute post-publish live visibility verification worker.
 * Catches TikTok Direct Post silent "Self Only" / private downgrades and YouTube privacy blocks,
 * updating the `Post` aggregate and alerting workspace owners immediately.
 */
export const runLiveVerificationOnce = (
  limit = 20,
): Effect.Effect<
  LiveVerificationRunSummary,
  WriterFencedError,
  | OperationalStore
  | TokenVault
  | SocialAdapterRegistry
  | AuthService
  | typeof PealApi.Client.Identifier
  | Mailer
  | ServerConfig
> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const vault = yield* TokenVault;
    const registry = yield* SocialAdapterRegistry;
    const auth = yield* AuthService;
    const peal = yield* PealApi.Client;
    const mailer = yield* Mailer;
    const config = yield* ServerConfig;

    const [jobs, headers] = yield* Effect.all(
      [
        store.claimDueJobs("liveVerification", { limit }).pipe(
          orElseWarnUnlessFenced({
            fallback: () => [],
            message: "Failed to claim due liveVerification jobs",
            operation: "claim_due_jobs",
            worker: "live-verification",
          }),
        ),
        auth.internalSystemHeaders("live-verification-worker"),
      ],
      { concurrency: 2 },
    );
    const appBase = config.appUrl.replace(/\/+$/u, "");

    let checked = 0;
    let verifiedPublicCount = 0;
    let restrictedCount = 0;

    yield* Effect.forEach(
      jobs,
      (job) =>
        Effect.gen(function* () {
          const payload = yield* Schema.decodeEffect(LiveVerificationPayloadSchema)(
            job.payloadJson,
          ).pipe(
            orElseWarnWorkerFailure({
              entityId: job.id,
              fallback: () => null,
              message: "Failed to decode liveVerification job payload",
              operation: "decode_job_payload",
              worker: "live-verification",
              workspaceId: job.workspaceId,
            }),
          );

          if (
            payload === null ||
            payload.platform === undefined ||
            payload.externalPostId === undefined ||
            payload.socialAccountId === undefined
          ) {
            yield* completeVerificationJob(store, {
              job,
              message: "Failed to complete skipped liveVerification job",
              workspaceId: job.workspaceId,
            });

            return;
          }

          const platform = payload.platform;
          const externalPostId = payload.externalPostId;
          const storedResult = yield* vault
            .getSocialCredential(payload.socialAccountId, {
              platform,
              workspaceId: payload.workspaceId,
            })
            .pipe(Effect.result);

          if (Result.isFailure(storedResult)) {
            const reason = storedResult.failure.reason;
            if (!isPermanentVaultCredentialError(storedResult.failure)) {
              if (job.attempts < job.maxAttempts) {
                const nowMs = yield* Clock.currentTimeMillis;
                const backoffMs = Math.min(
                  60_000 * 2 ** Math.max(0, job.attempts - 1),
                  MAX_LIVE_VERIFICATION_BACKOFF_MS,
                );
                yield* store
                  .failJob({
                    workspaceId: job.workspaceId,
                    jobId: job.id,
                    reason,
                    retryAtMs: nowMs + backoffMs,
                    expectedAttempts: job.attempts,
                  })
                  .pipe(
                    catchAndWarnWorkerFailure({
                      entityId: job.id,
                      message: "Failed to reschedule liveVerification job after vault error",
                      operation: "fail_job",
                      worker: "live-verification",
                      workspaceId: payload.workspaceId,
                    }),
                  );

                return;
              }

              yield* warnWorkerFailure({
                entityId: job.id,
                message: "Failing liveVerification job after exhausting vault credential retries",
                operation: "get_social_credential",
                reason,
                worker: "live-verification",
                workspaceId: payload.workspaceId,
              });
              yield* store
                .failJob({
                  workspaceId: job.workspaceId,
                  jobId: job.id,
                  reason,
                  retryAtMs: null,
                  expectedAttempts: job.attempts,
                })
                .pipe(
                  catchAndWarnWorkerFailure({
                    entityId: job.id,
                    message: "Failed to mark exhausted liveVerification job as failed",
                    operation: "fail_job",
                    worker: "live-verification",
                    workspaceId: payload.workspaceId,
                  }),
                );

              return;
            }

            yield* warnWorkerFailure({
              entityId: job.id,
              message: "Completing liveVerification job after permanent vault credential error",
              operation: "get_social_credential",
              reason,
              worker: "live-verification",
              workspaceId: payload.workspaceId,
            });
            yield* completeVerificationJob(store, {
              job,
              message: "Failed to complete liveVerification job after vault error",
              workspaceId: payload.workspaceId,
            });

            return;
          }

          const stored = storedResult.success;

          const workspaceId = WorkspaceId.make(payload.workspaceId);
          const postId = PostId.make(payload.postId);
          const targetId = PostTargetId.make(payload.targetId);

          const initialPostsView = yield* peal.WorkspacePosts.get(workspaceId, { headers }).pipe(
            orElseWarnWorkerFailure({
              entityId: payload.postId,
              fallback: () => null,
              message: "Failed to load WorkspacePosts view before live verification",
              operation: "get_workspace_posts",
              worker: "live-verification",
              workspaceId: payload.workspaceId,
            }),
          );
          if (
            isCancelledOrTargetDropped(initialPostsView, {
              postId: payload.postId,
              targetId: payload.targetId,
            })
          ) {
            yield* completeVerificationJob(store, {
              job,
              message: "Failed to complete skipped liveVerification job",
              workspaceId: payload.workspaceId,
            });
            return;
          }

          const viewTargetOptions = initialPostsView?.posts[payload.postId]?.targets?.find(
            (target) => target.targetId === payload.targetId,
          )?.options;
          const targetOptions = viewTargetOptions ?? payload.targetOptions;

          const adapter = registry.get(platform);
          const outcome = yield* adapter
            .verifyLive(
              stored.credentials,
              externalPostId,
              targetOptions !== undefined ? { targetOptions } : undefined,
            )
            .pipe(Effect.result);

          const targetKey = `${payload.workspaceId}:${payload.postId}:${payload.targetId}`;

          // Decide and commit inside the per-target lock; returns what to email
          // owners about (sent after the lock is released), or `null` for no alert.
          const restrictedAlert = yield* withLiveVerificationTargetLock(
            store,
            targetKey,
            Effect.gen(function* () {
              // Fence stale workers whose job lease expired and was reclaimed or completed
              // before mutating domain verification state or emailing workspace owners.
              const currentJob = yield* store.getJob(job.id).pipe(
                orElseWarnWorkerFailure({
                  entityId: job.id,
                  fallback: () => null,
                  message: "Failed to re-read liveVerification job for lease fence check",
                  operation: "get_job",
                  worker: "live-verification",
                  workspaceId: payload.workspaceId,
                }),
              );
              if (
                currentJob === null ||
                currentJob.status !== "running" ||
                currentJob.attempts !== job.attempts
              ) {
                return null;
              }

              checked += 1;

              const latestPostsView = yield* peal.WorkspacePosts.get(workspaceId, { headers }).pipe(
                orElseWarnWorkerFailure({
                  entityId: payload.postId,
                  fallback: () => null,
                  message: "Failed to re-load WorkspacePosts view during live verification",
                  operation: "get_workspace_posts",
                  worker: "live-verification",
                  workspaceId: payload.workspaceId,
                }),
              );
              if (
                isCancelledOrTargetDropped(latestPostsView, {
                  postId: payload.postId,
                  targetId: payload.targetId,
                })
              ) {
                yield* completeVerificationJob(store, {
                  job,
                  message: "Failed to complete skipped liveVerification job",
                  workspaceId: payload.workspaceId,
                });
                return null;
              }

              if (Result.isFailure(outcome)) {
                return yield* handleFailedLiveVerification({
                  failure: outcome.failure,
                  headers,
                  job,
                  peal,
                  platform,
                  postId,
                  store,
                  targetId,
                  targetIdRaw: payload.targetId,
                  workspaceId,
                  workspaceIdRaw: payload.workspaceId,
                });
              }

              if (outcome.success.pendingProcessing === true) {
                return yield* handlePendingLiveVerification({
                  headers,
                  job,
                  peal,
                  platform,
                  postId,
                  reason: outcome.success.reason,
                  store,
                  targetId,
                  targetIdRaw: payload.targetId,
                  workspaceId,
                  workspaceIdRaw: payload.workspaceId,
                });
              }

              const isPublic = outcome.success.verified && outcome.success.publiclyVisible;
              const matchesExpected = outcome.success.matchesExpectedVisibility ?? isPublic;
              const liveVerification = isPublic ? "verifiedPublic" : "restrictedOrPrivate";

              const recorded = yield* peal
                .RecordTargetLiveVerification(
                  new RecordTargetLiveVerification({
                    liveVerification,
                    postId,
                    targetId,
                    workspaceId,
                  }),
                  { headers },
                )
                .pipe(Effect.result);

              if (Result.isFailure(recorded)) {
                yield* warnWorkerFailure({
                  entityId: payload.targetId,
                  errorTag: recorded.failure._tag,
                  message: `Failed to record ${liveVerification} live verification status`,
                  operation: "record_live_verification",
                  reason: String(recorded.failure),
                  worker: "live-verification",
                  workspaceId: payload.workspaceId,
                });
              }

              yield* completeVerificationJob(store, {
                job,
                message: "Failed to complete liveVerification job",
                workspaceId: payload.workspaceId,
              });

              const afterComplete = yield* store.getJob(job.id).pipe(
                orElseWarnWorkerFailure({
                  entityId: job.id,
                  fallback: () => null,
                  message: "Failed to verify liveVerification job completion lease",
                  operation: "get_job",
                  worker: "live-verification",
                  workspaceId: payload.workspaceId,
                }),
              );
              const completedByThisAttempt =
                afterComplete === null ||
                (afterComplete.status === "completed" && afterComplete.attempts === job.attempts);

              if (Result.isFailure(recorded) || !completedByThisAttempt) {
                return null;
              }

              if (isPublic) {
                verifiedPublicCount += 1;
                return null;
              }

              if (matchesExpected) {
                return null;
              }

              restrictedCount += 1;

              return restrictedAlertOf(
                outcome.success.reason,
                latestPostsView?.posts[payload.postId]?.previewText,
              );
            }),
          );

          if (restrictedAlert === null) {
            return;
          }

          const postUrl = `${appBase}/${encodeURIComponent(payload.workspaceId)}/publish/${encodeURIComponent(payload.postId)}`;
          const owners = yield* store.listOwnerEmails(payload.workspaceId).pipe(
            orElseWarnWorkerFailure({
              fallback: () => [] as readonly string[],
              message: "Failed to list workspace owner emails for live verification alert",
              operation: "list_owner_emails",
              worker: "live-verification",
              workspaceId: payload.workspaceId,
            }),
          );

          yield* Effect.forEach(
            owners,
            (to) =>
              Effect.gen(function* () {
                const allowed = yield* takeOwnerMail({
                  billingEnabled: config.billingEnabled,
                  sort: "post",
                  store,
                  to,
                  workspaceId: payload.workspaceId,
                });
                if (!allowed) {
                  return;
                }

                yield* mailer.send({
                  email: {
                    failures: [
                      { failureReason: restrictedAlert.reason, platform, unconfirmed: true },
                    ],
                    kind: "postPublishFailed",
                    postPreview: restrictedAlert.postPreview,
                    postUrl,
                    workspaceName: yield* workspaceDisplayName(payload.workspaceId),
                  },
                  idempotencyKey: compositeKey(
                    "live-verify-restricted",
                    payload.workspaceId,
                    payload.postId,
                    payload.targetId,
                    to,
                  ),
                  to,
                });
              }).pipe(
                catchAndWarnWorkerFailure({
                  entityId: payload.targetId,
                  message: "Failed to send live verification alert email",
                  operation: "send_live_verification_email",
                  worker: "live-verification",
                  workspaceId: payload.workspaceId,
                }),
              ),
            { concurrency: 4, discard: true },
          );
        }).pipe(
          isolateWorkerItemDefect({
            entityId: job.id,
            fallback: () => undefined,
            message: "Unexpected defect while processing liveVerification job",
            operation: "process_live_verification_job",
            worker: "live-verification",
            workspaceId: job.workspaceId,
          }),
        ),
      { concurrency: 6, discard: true },
    );

    return { checked, restrictedCount, verifiedPublicCount };
  });
