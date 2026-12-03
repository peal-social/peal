import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Allowance } from "../Storage/Allowance.middleware.ts";
import { AltTextTooLong } from "./AltTextTooLong.rejection.ts";
import { ByteSize, ContentType, Kind } from "./Format.ts";
import { Key } from "./Key.ts";
import { Plan } from "./Plan.ts";
import { AltText, FileName } from "./Text.ts";

/** The id is already a file's: draw another. */
export class AssetExists extends Domain.Rejection(
  "AssetExists",
  { assetId: MediaAssetId },
  { httpApiStatus: 409, description: "A file already has this id. Draw another." },
) {}

/** The id cannot name a file in the bucket. */
export class InvalidAssetId extends Domain.Rejection(
  "InvalidAssetId",
  { assetId: Schema.String },
  {
    httpApiStatus: 400,
    description:
      "A file's id is 1 to 128 letters, digits, `-` and `_`, starting with a letter or a digit.",
  },
) {}

/** Peal does not store files of this content type. */
export class UnsupportedType extends Domain.Rejection(
  "UnsupportedType",
  { contentType: Schema.String },
  {
    httpApiStatus: 415,
    description:
      "Peal stores GIF, JPEG, PNG and WebP images, MP4 and QuickTime videos, PDF documents, and MP3, M4A and WAV audio.",
  },
) {}

/** The file is larger than Peal stores for its kind. */
export class TooLarge extends Domain.Rejection(
  "TooLarge",
  { byteSize: Schema.Int, kind: Kind, maxByteSize: Schema.Int },
  { httpApiStatus: 413, description: "The file is larger than Peal stores for its kind." },
) {}

/** The workspace's storage, pooled with its customer's other workspaces, has no room for the file. */
export class StorageFull extends Domain.Rejection(
  "StorageFull",
  { allowance: Schema.Int, used: Schema.Int, requested: Schema.Int },
  {
    httpApiStatus: 402,
    description:
      "The plan's media storage has no room for this file: `used` counts every file of the customer's workspaces, uploads not finished yet included.",
  },
) {}

/**
 * A member declared a file and Peal took room for it: the client now sends
 * the bytes straight to the bucket, by the plan, before the window ends.
 */
export class UploadCreated extends Domain.Event("UploadCreated", {
  workspaceId: WorkspaceId,
  contentType: ContentType,
  byteSize: ByteSize,
  key: Key,
  fileName: Schema.NullOr(FileName),
  altText: Schema.NullOr(AltText),
  /** Made or changed by AI; absent when the declaration did not say so. */
  aiGenerated: Schema.optionalKey(Schema.Boolean),
  plan: Plan,
  windowEndsAt: Schema.DateTimeUtc,
}) {}

/** A workspace's storage took room for a file. `usedAfter` is what it counts with it. */
export class RoomTaken extends Domain.Event("RoomTaken", {
  assetId: MediaAssetId,
  bytes: Schema.Int,
  usedAfter: Schema.Int,
}) {}

/**
 * Declare a file before sending it: its content type and exact size, the
 * name it has on the device, and its description. The client draws the
 * file's id. Peal checks the type, the kind's size limit and the room left
 * in the workspace's storage, records the file as pending, and answers how
 * to send it: in one request, or in parts. The signed requests come from the
 * `Target` query. `Creation` decides it across the file and the workspace's
 * storage.
 */
export class CreateUpload extends Domain.Command(
  "CreateUpload",
  {
    middleware: [Session, Audited, Allowance],
    input: {
      assetId: MediaAssetId,
      workspaceId: WorkspaceId,
      contentType: Schema.String.check(Schema.isMaxLength(255)),
      byteSize: ByteSize,
      fileName: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4096))),
      altText: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(20_000))),
      /** Whether the file was made or changed by AI: what the platforms' AI labels are offered from. */
      aiGenerated: Schema.optionalKey(Schema.Boolean),
    },
    events: [UploadCreated, RoomTaken],
    rejects: [
      MissingPermission,
      InvalidAssetId,
      AssetExists,
      UnsupportedType,
      TooLarge,
      AltTextTooLong,
      StorageFull,
    ],
    reply: { plan: Plan, windowEndsAt: Schema.DateTimeUtc },
  },
  {
    description:
      "Declares a file before sending it: its content type, its exact size in bytes, its name, its description and whether AI made it, under an id the caller draws. Checks the type, the size limit of its kind and the room in the workspace's storage, which every file of the customer's workspaces shares. Answers how to send the bytes (one request, or parts) and until when; the signed requests come from the upload target. Needs media:upload.",
  },
) {}
