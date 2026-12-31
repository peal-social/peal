import { WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type { SqlClient } from "effect/sql/SqlClient";
import type { ScheduledJobRecord } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { PlatformStore } from "../db/PlatformStore.ts";
import type { WriterFencedError } from "../db/WriterFence.ts";
import { deleteLocalMedia, deleteWorkspaceLocalMedia } from "../media/LocalMedia.ts";
import { makeStorageHttpClient, MediaStorage } from "../media/MediaStorage.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import { listUnfollowedMediaDeletions } from "../runtime/DomainObjectOwnership.ts";
import type { MediaRef } from "./JobIds.ts";
import { retryLastingJob, scheduleMediaDeletion, workspaceMediaDeletionJobId } from "./JobIds.ts";
import {
  catchAndWarnWorkerFailure,
  isolateWorkerItemDefect,
  orElseWarnUnlessFenced,
  warnWorkerFailure,
} from "./WorkerMetrics.ts";

const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;
const RESUMED_DELETIONS_PER_RUN = 500;

/** Schedules the deletion of files that earlier versions left in storage, each of them once. */
export const resumeUnfollowedMediaDeletions = (sql: SqlClient) =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const left = yield* listUnfollowedMediaDeletions(sql, RESUMED_DELETIONS_PER_RUN);
    for (const media of left) {
      yield* store.applyAtVersion(
        // Any version the domain reaches comes after this one.
        { key: `MediaAsset/${media.mediaId}`, version: 0, workspaceId: media.workspaceId },
        Effect.andThen(
          store.deleteMediaAsset(media.workspaceId, media.mediaId),
          scheduleMediaDeletion(store, media),
        ),
      );
    }

    return left.length;
  });

export interface MediaDeletionRunSummary {
  readonly deletedFiles: number;
  readonly failedDeletions: number;
}

/**
 * Claims due `mediaDeletion` jobs and deletes the files of deleted media, aborted uploads and
 * erased workspaces.
 */
export const runMediaDeletionOnce = (
  limit = 20,
): Effect.Effect<MediaDeletionRunSummary, WriterFencedError, OperationalStore> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    const maybeMediaStorage = yield* Effect.serviceOption(MediaStorage);
    const maybePlatformStore = yield* Effect.serviceOption(PlatformStore);
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);
    const httpClient = Option.getOrUndefined(Option.map(maybePublicHttp, makeStorageHttpClient));

    /** Without this, an upload that was still open could store the file again. */
    const closeUpload = (platformStore: PlatformStore["Service"], upload: MediaRef) =>
      Effect.gen(function* () {
        const claimed = yield* platformStore.claimUploadSessionTransition({
          ...upload,
          targetStatus: "aborting",
        });
        if (claimed.kind === "claimed") {
          yield* platformStore.finalizeUploadSession({ ...upload, nextStatus: "aborted" });
        }
      });

    const deleteFiles = (media: MediaRef) =>
      Effect.gen(function* () {
        // Only an aborted upload can have a row here: its file was registered another way.
        if ((yield* store.getMediaAsset(media.workspaceId, media.mediaId)) !== null) {
          return 0;
        }
        if (Option.isSome(maybePlatformStore)) {
          yield* closeUpload(maybePlatformStore.value, media);
        }
        deleteLocalMedia(media.workspaceId, media.mediaId);

        return Option.isSome(maybeMediaStorage)
          ? yield* maybeMediaStorage.value.deleteMediaFiles({
              ...(httpClient === undefined ? {} : { httpClient }),
              mediaAssetId: media.mediaId,
              workspaceId: media.workspaceId,
            })
          : 0;
      });

    const deleteWorkspaceFiles = (workspaceId: string) =>
      Effect.suspend(() => {
        deleteWorkspaceLocalMedia(workspaceId);

        return Option.isSome(maybeMediaStorage)
          ? maybeMediaStorage.value.deleteWorkspaceMedia(WorkspaceId.make(workspaceId), httpClient)
          : Effect.succeed(0);
      });

    const jobs = yield* store.claimDueJobs("mediaDeletion", { limit }).pipe(
      orElseWarnUnlessFenced({
        fallback: () => [],
        message: "Failed to claim due mediaDeletion jobs",
        operation: "claim_due_jobs",
        worker: "media-deletion",
      }),
    );

    let deletedFiles = 0;
    let failedDeletions = 0;

    const runJob = (job: ScheduledJobRecord) =>
      Effect.gen(function* () {
        const isOfWorkspace = job.id === workspaceMediaDeletionJobId(job.workspaceId);
        const outcome = yield* (
          isOfWorkspace
            ? deleteWorkspaceFiles(job.workspaceId)
            : deleteFiles({ mediaId: job.targetRef, workspaceId: job.workspaceId })
        ).pipe(Effect.result);
        if (Result.isSuccess(outcome)) {
          deletedFiles += outcome.success;
          // Nothing of an erased workspace stays, this job included.
          yield* isOfWorkspace
            ? store.cancelJob(job.workspaceId, job.id)
            : store.completeJob({
                workspaceId: job.workspaceId,
                jobId: job.id,
                expectedAttempts: job.attempts,
              });

          return;
        }

        failedDeletions += 1;
        const { reason } = outcome.failure;
        yield* warnWorkerFailure({
          entityId: job.id,
          errorTag: outcome.failure._tag,
          message: "Failed to delete a media file from storage",
          operation: "delete_media_files",
          reason,
          worker: "media-deletion",
          workspaceId: job.workspaceId,
        });
        yield* retryLastingJob(store, job, reason, MAX_BACKOFF_MS);
      }).pipe(
        catchAndWarnWorkerFailure({
          entityId: job.id,
          message: "Failed to update a mediaDeletion job",
          operation: "settle_job",
          worker: "media-deletion",
          workspaceId: job.workspaceId,
        }),
        isolateWorkerItemDefect({
          entityId: job.id,
          fallback: () => undefined,
          message: "Unexpected defect while processing mediaDeletion job",
          operation: "process_media_deletion_job",
          worker: "media-deletion",
          workspaceId: job.workspaceId,
        }),
      );
    yield* Effect.forEach(jobs, runJob, { concurrency: 4, discard: true });

    return { deletedFiles, failedDeletions };
  });
