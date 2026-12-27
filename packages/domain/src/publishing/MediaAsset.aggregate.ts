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
    DeleteMediaAsset: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "media:write", "workspace:write");

      if (state._tag === "Absent" || state.workspaceId !== command.workspaceId) {
        // The library lists files no command registered, and another workspace may have used the id.
        const { listed } = yield* LibraryFile;
        if (!listed) {
          return yield* new MediaNotFound();
        }
      } else if (state._tag === "Deleted") {
        return [];
      }

      return [new MediaDeleted({ mediaId: command.mediaId, workspaceId: command.workspaceId })];
    }),
    MarkMediaFailed: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "media:write", "workspace:write");

      if (state._tag === "Absent" || state.workspaceId !== command.workspaceId) {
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
          mediaId: command.mediaId,
          reason: command.reason,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    MarkMediaReady: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "media:write", "workspace:write");

      if (state._tag === "Absent" || state.workspaceId !== command.workspaceId) {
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
          byteSize: command.byteSize,
          contentType: state.contentType,
          durationMs: command.durationMs,
          height: command.height,
          mediaId: command.mediaId,
          sha256: command.sha256,
          width: command.width,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    ReserveMediaUpload: Effect.fn(function* (state, command) {
      yield* requireWorkspaceAccess(command.workspaceId, "media:write", "workspace:write");

      if (state._tag !== "Absent") {
        return yield* new MediaAlreadyExists();
      }

      const mediaPrefix = `workspaces/${command.workspaceId}/media/${command.mediaId}/`;
      if (!command.storageKey.startsWith(mediaPrefix)) {
        return yield* new Forbidden({
          reason: `storageKey must be the objectKey Peal gave out together with this mediaId, which begins with ${mediaPrefix}.`,
        });
      }

      return [
        new MediaUploadReserved({
          byteSize: command.byteSize,
          contentType: command.contentType,
          fileName: command.fileName,
          mediaId: command.mediaId,
          storageKey: command.storageKey,
          ...(command.uploadId !== undefined ? { uploadId: command.uploadId } : {}),
          workspaceId: command.workspaceId,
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
  keyOf: (command) => command.mediaId,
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
