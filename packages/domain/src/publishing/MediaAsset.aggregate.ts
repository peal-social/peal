import * as Domain from "@alchemy.run/domain";
import { MediaAssetId, WorkspaceId } from "@peal/shared/Ids";
import { MediaType } from "@peal/shared/Platforms";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { requireWorkspaceAccess } from "../shared/Authorization.ts";
import { Forbidden } from "../shared/Rejections.ts";
import {
  DeleteMediaAsset,
  MarkMediaFailed,
  MarkMediaReady,
  MediaAlreadyDeleted,
  MediaAlreadyExists,
  MediaDeleted,
  MediaMarkedFailed,
  MediaMarkedReady,
  MediaNotFound,
  MediaUploadReserved,
  PositiveInt,
  ReserveMediaUpload,
} from "./MediaAsset.command.ts";
import { LibraryFile } from "./MediaLibrary.middleware.ts";

/** Zero-recompression media asset metadata stored verbatim from presigned S3/R2 upload. */
export const MediaAssetState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Uploading", {
    byteSize: PositiveInt,
    contentType: MediaType,
    fileName: Schema.NonEmptyString,
    mediaId: MediaAssetId,
    storageKey: Schema.NonEmptyString,
    uploadId: Schema.optionalKey(Schema.NonEmptyString),
    workspaceId: WorkspaceId,
  }),
  Schema.TaggedStruct("Ready", {
    byteSize: PositiveInt,
    contentType: MediaType,
    durationMs: Schema.NullOr(PositiveInt),
    fileName: Schema.NonEmptyString,
    height: Schema.NullOr(PositiveInt),
    mediaId: MediaAssetId,
    sha256: Schema.NonEmptyString,
    storageKey: Schema.NonEmptyString,
    width: Schema.NullOr(PositiveInt),
    workspaceId: WorkspaceId,
  }),
  Schema.TaggedStruct("Failed", {
    mediaId: MediaAssetId,
    reason: Schema.NonEmptyString,
    workspaceId: WorkspaceId,
  }),
  Schema.TaggedStruct("Deleted", {
    workspaceId: WorkspaceId,
  }),
]);
export type MediaAssetState = typeof MediaAssetState.Type;

export class MediaAsset extends Domain.Aggregate("MediaAsset", {
  commands: [ReserveMediaUpload, MarkMediaReady, MarkMediaFailed, DeleteMediaAsset],
  decide: {
    DeleteMediaAsset: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "media:write", "workspace:write");

      if (state._tag === "Absent" || state.workspaceId !== cmd.workspaceId) {
        // The library lists files no command registered, and another workspace may have used the id.
        const { listed } = yield* LibraryFile;
        if (!listed) {
          return yield* new MediaNotFound();
        }
      } else if (state._tag === "Deleted") {
        return [];
      }

      return [new MediaDeleted({ mediaId: cmd.mediaId, workspaceId: cmd.workspaceId })];
    }),
    MarkMediaFailed: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "media:write", "workspace:write");

      if (state._tag === "Absent" || state.workspaceId !== cmd.workspaceId) {
        return yield* new MediaNotFound();
      }

      if (state._tag === "Deleted") {
        return yield* new MediaAlreadyDeleted();
      }

      if (state._tag !== "Uploading") {
        return [];
      }

      return [
        new MediaMarkedFailed({
          mediaId: cmd.mediaId,
          reason: cmd.reason,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    MarkMediaReady: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "media:write", "workspace:write");

      if (state._tag === "Absent" || state.workspaceId !== cmd.workspaceId) {
        return yield* new MediaNotFound();
      }

      if (state._tag === "Deleted") {
        return yield* new MediaAlreadyDeleted();
      }

      if (state._tag !== "Uploading") {
        return [];
      }

      return [
        new MediaMarkedReady({
          byteSize: cmd.byteSize,
          contentType: state.contentType,
          durationMs: cmd.durationMs,
          height: cmd.height,
          mediaId: cmd.mediaId,
          sha256: cmd.sha256,
          width: cmd.width,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    ReserveMediaUpload: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "media:write", "workspace:write");

      if (state._tag !== "Absent") {
        return yield* new MediaAlreadyExists();
      }

      const mediaPrefix = `workspaces/${cmd.workspaceId}/media/${cmd.mediaId}/`;
      if (!cmd.storageKey.startsWith(mediaPrefix)) {
        return yield* new Forbidden({
          reason: `storageKey must be the objectKey Peal gave out together with this mediaId, which begins with ${mediaPrefix}.`,
        });
      }

      return [
        new MediaUploadReserved({
          byteSize: cmd.byteSize,
          contentType: cmd.contentType,
          fileName: cmd.fileName,
          mediaId: cmd.mediaId,
          storageKey: cmd.storageKey,
          ...(cmd.uploadId !== undefined ? { uploadId: cmd.uploadId } : {}),
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
  },
  evolve: {
    MediaDeleted: (_, event) => ({ _tag: "Deleted" as const, workspaceId: event.workspaceId }),
    MediaMarkedFailed: (state, event) =>
      state._tag === "Uploading"
        ? {
            _tag: "Failed" as const,
            mediaId: event.mediaId,
            reason: event.reason,
            workspaceId: event.workspaceId,
          }
        : state,
    MediaMarkedReady: (state, event) =>
      state._tag === "Uploading"
        ? {
            _tag: "Ready" as const,
            byteSize: event.byteSize,
            contentType: state.contentType,
            durationMs: event.durationMs,
            fileName: state.fileName,
            height: event.height,
            mediaId: event.mediaId,
            sha256: event.sha256,
            storageKey: state.storageKey,
            width: event.width,
            workspaceId: event.workspaceId,
          }
        : state,
    MediaUploadReserved: (_, event) => ({
      _tag: "Uploading" as const,
      byteSize: event.byteSize,
      contentType: event.contentType,
      fileName: event.fileName,
      mediaId: event.mediaId,
      storageKey: event.storageKey,
      ...(event.uploadId !== undefined ? { uploadId: event.uploadId } : {}),
      workspaceId: event.workspaceId,
    }),
  },
  id: MediaAssetId,
  initial: { _tag: "Absent" },
  keyOf: (cmd) => cmd.mediaId,
  reply: {
    ReserveMediaUpload: (state) => ({
      mediaId: state._tag === "Uploading" ? state.mediaId : MediaAssetId.make("absent"),
    }),
  },
  state: MediaAssetState,
  transitions: {
    DeletedMediaStaysDeleted: ({ after, before }) =>
      before._tag !== "Deleted" || after._tag === "Deleted",
    ReadyMediaNeverFails: ({ after, before }) => before._tag !== "Ready" || after._tag !== "Failed",
  },
}) {}
