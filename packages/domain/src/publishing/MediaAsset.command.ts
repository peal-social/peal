import * as Domain from "@alchemy.run/domain";
import { MediaAssetId, WorkspaceId } from "@peal/shared/Ids";
import { MediaType } from "@peal/shared/Platforms";
import * as Schema from "effect/Schema";
import { Forbidden } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { MediaLibrary } from "./MediaLibrary.middleware.ts";

export const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export class MediaAlreadyExists extends Domain.Rejection("MediaAlreadyExists") {}
export class MediaNotFound extends Domain.Rejection("MediaNotFound") {}
export class MediaAlreadyDeleted extends Domain.Rejection("MediaAlreadyDeleted") {}

export class MediaUploadReserved extends Domain.Event("MediaUploadReserved", {
  byteSize: PositiveInt,
  contentType: MediaType,
  fileName: Schema.NonEmptyString,
  mediaId: MediaAssetId,
  storageKey: Schema.NonEmptyString,
  uploadId: Schema.optionalKey(Schema.NonEmptyString),
  workspaceId: WorkspaceId,
}) {}

export class MediaMarkedReady extends Domain.Event("MediaMarkedReady", {
  byteSize: PositiveInt,
  contentType: Schema.optionalKey(MediaType),
  durationMs: Schema.NullOr(PositiveInt),
  height: Schema.NullOr(PositiveInt),
  mediaId: MediaAssetId,
  sha256: Schema.NonEmptyString,
  width: Schema.NullOr(PositiveInt),
  workspaceId: WorkspaceId,
}) {}

export class MediaMarkedFailed extends Domain.Event("MediaMarkedFailed", {
  mediaId: MediaAssetId,
  reason: Schema.NonEmptyString,
  workspaceId: WorkspaceId,
}) {}

export class MediaDeleted extends Domain.Event("MediaDeleted", {
  mediaId: MediaAssetId,
  workspaceId: WorkspaceId,
}) {}

/** Names and references of a file. S3 keys take 1,024 bytes at most, and its upload ids may be longer. */
const MediaTextInput = Schema.NonEmptyString.check(Schema.isMaxLength(2048));

export class ReserveMediaUpload extends Domain.Command("ReserveMediaUpload", {
  events: [MediaUploadReserved],
  input: {
    byteSize: PositiveInt,
    contentType: MediaType,
    fileName: MediaTextInput,
    mediaId: MediaAssetId,
    storageKey: MediaTextInput,
    uploadId: Schema.optionalKey(MediaTextInput),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, MediaAlreadyExists],
  reply: { mediaId: MediaAssetId },
}) {}

export class MarkMediaReady extends Domain.Command("MarkMediaReady", {
  events: [MediaMarkedReady],
  input: {
    byteSize: PositiveInt,
    durationMs: Schema.NullOr(PositiveInt),
    height: Schema.NullOr(PositiveInt),
    mediaId: MediaAssetId,
    sha256: MediaTextInput,
    width: Schema.NullOr(PositiveInt),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, MediaNotFound, MediaAlreadyDeleted],
}) {}

export class MarkMediaFailed extends Domain.Command("MarkMediaFailed", {
  events: [MediaMarkedFailed],
  input: {
    mediaId: MediaAssetId,
    reason: Schema.NonEmptyString,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, MediaNotFound, MediaAlreadyDeleted],
}) {}

export class DeleteMediaAsset extends Domain.Command("DeleteMediaAsset", {
  events: [MediaDeleted],
  input: {
    mediaId: MediaAssetId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session, MediaLibrary],
  rejects: [Forbidden, MediaNotFound],
}) {}
