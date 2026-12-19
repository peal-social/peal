import { PealApi, RecordTargetLiveVerification } from "@peal/domain";
import { PostId, PostTargetId, WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { SocialAdapterRegistry } from "../adapters/social/SocialAdapter.ts";
import { AuthService } from "../auth/AuthService.ts";
import { TokenVault } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { Mailer } from "../mail/Mailer.ts";
import { LiveVerificationPayloadSchema } from "./PostDispatchWorker.ts";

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

const isPermanentVaultCredentialError = (reason: string): boolean =>
  reason.startsWith("No encrypted social credentials found") ||
  reason.includes("does not belong to workspace") ||
  reason.includes(", expected ");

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
  postId: string,
  targetId: string,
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

/**
 * 5-minute post-publish live visibility verification worker.
 * Catches TikTok Direct Post silent "Self Only" / private downgrades and YouTube privacy blocks,
 * updating the `Post` aggregate and alerting workspace owners immediately.
 */
export const runLiveVerificationOnce = (
  limit = 20,
): Effect.Effect<
  LiveVerificationRunSummary,
  never,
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
        store.claimDueJobs("liveVerification", limit).pipe(Effect.orElseSucceed(() => [])),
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
          ).pipe(Effect.orElseSucceed(() => null));

          if (
            payload === null ||
            payload.platform === undefined ||
            payload.externalPostId === undefined ||
            payload.socialAccountId === undefined
          ) {
            yield* store.completeJob(job.id, job.attempts).pipe(Effect.ignore);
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
            if (!isPermanentVaultCredentialError(reason)) {
              if (job.attempts < job.maxAttempts) {
                const nowMs = yield* Clock.currentTimeMillis;
                const backoffMs = Math.min(
                  60_000 * 2 ** Math.max(0, job.attempts - 1),
                  MAX_LIVE_VERIFICATION_BACKOFF_MS,
                );
                yield* store
                  .failJob(job.id, reason, nowMs + backoffMs, job.attempts)
                  .pipe(Effect.ignore);
                return;
              }

              yield* store.failJob(job.id, reason, null, job.attempts).pipe(Effect.ignore);
              return;
            }

            yield* store.completeJob(job.id, job.attempts).pipe(Effect.ignore);
            return;
          }

          const stored = storedResult.success;

          const workspaceId = WorkspaceId.make(payload.workspaceId);
          const postId = PostId.make(payload.postId);
          const targetId = PostTargetId.make(payload.targetId);

          const initialPostsView = yield* peal.WorkspacePosts.get(workspaceId, { headers }).pipe(
            Effect.orElseSucceed(() => null),
          );
          if (isCancelledOrTargetDropped(initialPostsView, payload.postId, payload.targetId)) {
            yield* store.completeJob(job.id, job.attempts).pipe(Effect.ignore);
            return;
          }

          const adapter = registry.get(platform);
          const outcome = yield* adapter
            .verifyLive(stored.credentials, externalPostId)
            .pipe(Effect.result);

          const targetKey = `${payload.workspaceId}:${payload.postId}:${payload.targetId}`;

          // Decide and commit inside the per-target lock; returns the restricted-alert reason to
          // email owners about (sent after the lock is released), or `null` for no alert.
          const restrictedAlertReason = yield* withLiveVerificationTargetLock(
            store,
            targetKey,
            Effect.gen(function* () {
              // Fence stale workers whose job lease expired and was reclaimed or completed
              // before mutating domain verification state or emailing workspace owners.
              const currentJob = yield* store.getJob(job.id).pipe(Effect.orElseSucceed(() => null));
              if (
                currentJob === null ||
                currentJob.status !== "running" ||
                currentJob.attempts !== job.attempts
              ) {
                return null;
              }

              checked += 1;

              const latestPostsView = yield* peal.WorkspacePosts.get(workspaceId, { headers }).pipe(
                Effect.orElseSucceed(() => null),
              );
              if (isCancelledOrTargetDropped(latestPostsView, payload.postId, payload.targetId)) {
                yield* store.completeJob(job.id, job.attempts).pipe(Effect.ignore);
                return null;
              }

              if (Result.isFailure(outcome)) {
                const isTransient =
                  outcome.failure.kind === "rate_limited" ||
                  outcome.failure.kind === "network_error";
                if (isTransient && job.attempts < job.maxAttempts) {
                  const nowMs = yield* Clock.currentTimeMillis;
                  const backoffMs = Math.min(
                    60_000 * job.attempts,
                    MAX_LIVE_VERIFICATION_BACKOFF_MS,
                  );
                  yield* store
                    .failJob(job.id, outcome.failure.reason, nowMs + backoffMs, job.attempts)
                    .pipe(Effect.ignore);
                  return null;
                }

                yield* peal
                  .RecordTargetLiveVerification(
                    new RecordTargetLiveVerification({
                      liveVerification: "unknown",
                      postId,
                      targetId,
                      workspaceId,
                    }),
                    { headers },
                  )
                  .pipe(Effect.ignore);
                yield* store.completeJob(job.id, job.attempts).pipe(Effect.ignore);
                return null;
              }

              const isPublic = outcome.success.verified && outcome.success.publiclyVisible;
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

              yield* store.completeJob(job.id, job.attempts).pipe(Effect.ignore);

              const afterComplete = yield* store
                .getJob(job.id)
                .pipe(Effect.orElseSucceed(() => null));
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

              restrictedCount += 1;

              return (
                outcome.success.reason ??
                "Post was accepted by the platform API but is currently private or restricted on the live profile."
              );
            }),
          );

          if (restrictedAlertReason === null) {
            return;
          }

          const postUrl = `${appBase}/${encodeURIComponent(payload.workspaceId)}/publish/${encodeURIComponent(payload.postId)}`;
          const owners = yield* store
            .listOwnerEmails(payload.workspaceId)
            .pipe(Effect.orElseSucceed(() => [] as readonly string[]));

          yield* Effect.forEach(
            owners,
            (to) =>
              mailer
                .send({
                  email: {
                    failureReason: restrictedAlertReason,
                    kind: "postPublishFailed",
                    platform,
                    postPreview: `Live verification flagged ${externalPostId}`,
                    postUrl,
                    unconfirmed: true,
                    workspaceName: payload.workspaceId,
                  },
                  idempotencyKey: `live-verify-restricted-${payload.postId}-${payload.targetId}-${to}`,
                  to,
                })
                .pipe(Effect.ignore),
            { concurrency: 4, discard: true },
          );
        }),
      { concurrency: 6, discard: true },
    );

    return { checked, restrictedCount, verifiedPublicCount };
  });
