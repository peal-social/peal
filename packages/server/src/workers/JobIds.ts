import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type {
  OperationalStoreError,
  OperationalStoreShape,
  ScheduledJobRecord,
} from "../db/OperationalStore.ts";
import { JOB_ROUND_DELAY_MS } from "../db/OperationalStoreTypes.ts";
import { compositeKey } from "../shared/CompositeKey.ts";

/** A job's stored id, and the id earlier versions gave the same job. */
export interface JobId {
  readonly id: string;
  readonly legacyId: string;
}

export const publishJobId = (workspaceId: string, postId: string): JobId => ({
  id: compositeKey("pub", workspaceId, postId),
  legacyId: `pub_${workspaceId}_${postId}`,
});

export const publishTargetRetryJobId = (input: {
  readonly postId: string;
  readonly round: number;
  readonly targetId: string;
  readonly workspaceId: string;
}): JobId => {
  const id = compositeKey(
    "pub-retry",
    input.workspaceId,
    input.postId,
    input.targetId,
    String(input.round),
  );

  return { id, legacyId: id };
};

export const liveVerificationJobId = (input: {
  readonly postId: string;
  readonly targetId: string;
  readonly workspaceId: string;
}): JobId => ({
  id: compositeKey("verify", input.workspaceId, input.postId, input.targetId),
  legacyId: `verify_${input.postId}_${input.targetId}`,
});

/** `identity` tells apart two deliveries of one event type about one subject. */
export const webhookJobId = (input: {
  readonly endpointId: string;
  readonly eventType: string;
  readonly identity?: string;
  readonly subjectId: string;
  readonly workspaceId: string;
}): JobId => {
  const identity = input.identity === undefined ? [] : [input.identity];

  return {
    id: compositeKey(
      "wh",
      input.workspaceId,
      input.endpointId,
      input.subjectId,
      input.eventType,
      ...identity,
    ),
    legacyId: ["wh", input.endpointId, input.subjectId, input.eventType, ...identity].join("_"),
  };
};

export const erasureJobId = (workspaceId: string): string => compositeKey("erase", workspaceId);

export const withdrawalEmailRetryJobId = (workspaceId: string, referenceId: string): string =>
  compositeKey("withdraw-email", workspaceId, referenceId);

export const contractConfirmationEmailRetryJobId = (
  workspaceId: string,
  subscriptionId: string,
): string => compositeKey("contract-email", workspaceId, subscriptionId);

/** This workspace's job stored under either id. */
export const findJob = (
  store: OperationalStoreShape,
  workspaceId: string,
  { id, legacyId }: JobId,
): Effect.Effect<ScheduledJobRecord | null, OperationalStoreError> =>
  Effect.gen(function* () {
    for (const candidate of [id, legacyId]) {
      const job = yield* store.getJob(candidate);
      if (job !== null && job.workspaceId === workspaceId) {
        return job;
      }
    }

    return null;
  });

/**
 * Stores a job under its id. When an earlier version stored the same job, a finished one stands, a
 * running one takes the request under the id it has, and any other is replaced, so the work still
 * happens once.
 */
export const enqueueJobOnce = (
  store: OperationalStoreShape,
  { id, legacyId }: JobId,
  job: Omit<Parameters<OperationalStoreShape["enqueueJob"]>[0], "id">,
): Effect.Effect<void, OperationalStoreError> =>
  Effect.gen(function* () {
    const legacy = yield* store.getJob(legacyId);
    if (
      legacy !== null &&
      legacy.workspaceId === job.workspaceId &&
      legacy.kind === job.kind &&
      legacy.targetRef === job.targetRef
    ) {
      if (legacy.status === "completed") {
        return;
      }
      if (legacy.status === "running") {
        yield* store.enqueueJob({ ...job, id: legacyId });

        return;
      }
      yield* store.cancelJob(job.workspaceId, legacyId);
    }
    yield* store.enqueueJob({ ...job, id });
  });

/**
 * Has a job of one of the `LASTING_JOB_KINDS` tried again after a failure: with backoff while it
 * has attempts left, then in a new round of them.
 */
export const retryLastingJob = (
  store: OperationalStoreShape,
  { attempts, id, maxAttempts, workspaceId }: ScheduledJobRecord,
  reason: string,
  maxBackoffMs: number,
): Effect.Effect<void, OperationalStoreError> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const backoffMs = Math.min(60_000 * 2 ** Math.max(0, attempts - 1), maxBackoffMs);

    yield* attempts < maxAttempts
      ? store.failJob({
          workspaceId,
          jobId: id,
          reason,
          retryAtMs: nowMs + backoffMs,
          expectedAttempts: attempts,
        })
      : store.restartJob({
          workspaceId,
          jobId: id,
          reason,
          runAtMs: nowMs + JOB_ROUND_DELAY_MS,
          expectedAttempts: attempts,
        });
  });

/** By then, no upload address given out before the deletion stores anything any more. */
const LATE_MEDIA_DELETION_DELAY_MS = 60 * 60 * 1000;
const MEDIA_DELETION_MAX_ATTEMPTS = 12;

export interface MediaRef {
  readonly mediaId: string;
  readonly workspaceId: string;
}

/**
 * Has the worker delete what storage holds for one media file, now and once more when the
 * addresses to upload it with have ended.
 */
export const scheduleMediaDeletion = (
  store: OperationalStoreShape,
  { mediaId, workspaceId }: MediaRef,
): Effect.Effect<void, OperationalStoreError> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    for (const pass of ["now", "late"] as const) {
      yield* store.enqueueJob({
        fingerprint: null,
        id: compositeKey("media-delete", workspaceId, mediaId, pass),
        kind: "mediaDeletion",
        maxAttempts: MEDIA_DELETION_MAX_ATTEMPTS,
        payloadJson: "{}",
        runAtMs: pass === "now" ? nowMs : nowMs + LATE_MEDIA_DELETION_DELAY_MS,
        targetRef: mediaId,
        workspaceId,
      });
    }
  });

/** The job that deletes every file of an erased workspace. Its id has no media in it. */
export const workspaceMediaDeletionJobId = (workspaceId: string): string =>
  compositeKey("media-delete", workspaceId);

/**
 * Has the worker delete an erased workspace's files once more, when the addresses to upload them
 * with have ended. This replaces the late pass of each of its media, which the erasure drops.
 */
export const scheduleWorkspaceMediaDeletion = (
  store: OperationalStoreShape,
  workspaceId: string,
): Effect.Effect<void, OperationalStoreError> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    yield* store.enqueueJob({
      fingerprint: null,
      id: workspaceMediaDeletionJobId(workspaceId),
      kind: "mediaDeletion",
      maxAttempts: MEDIA_DELETION_MAX_ATTEMPTS,
      payloadJson: "{}",
      runAtMs: nowMs + LATE_MEDIA_DELETION_DELAY_MS,
      targetRef: workspaceId,
      workspaceId,
    });
  });
