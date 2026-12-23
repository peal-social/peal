import * as Effect from "effect/Effect";
import type {
  OperationalStoreError,
  OperationalStoreShape,
  ScheduledJobRecord,
} from "../db/OperationalStore.ts";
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
 * Stores a job under its id. When an earlier version stored the same job, a finished or running one
 * is left to stand, as `enqueueJob` does for its own id, and a waiting one is replaced, so the work
 * still happens once.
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
      if (legacy.status === "completed" || legacy.status === "running") {
        return;
      }
      yield* store.cancelJob(job.workspaceId, legacyId);
    }
    yield* store.enqueueJob({ ...job, id });
  });
