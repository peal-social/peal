import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContentType } from "./Format.ts";
import { Key } from "./Key.ts";
import { RejectionReason } from "./State.ts";

/**
 * What the bucket holds under a file's key once its parts, if any, are
 * joined: nothing yet, or an object of this size and content type, as the
 * bucket reports them.
 */
export const Arrival = Schema.Union([
  Schema.TaggedStruct("Missing", {}),
  Schema.TaggedStruct("Found", { byteSize: Schema.Int, contentType: Schema.String }),
]);
export type Arrival = typeof Arrival.Type;

/** The bytes have not all arrived: the file is pending again, and can be completed again. */
export class UploadIncomplete extends Domain.Event("UploadIncomplete", {}) {}

/** The bucket holds the declared size and type: the file is probed next. */
export class UploadStored extends Domain.Event("UploadStored", {
  key: Key,
  contentType: ContentType,
}) {}

/**
 * The stored bytes are not the file declared: refused, and deleted from the
 * bucket next. `released` is the room its workspace gives back.
 */
export class UploadRejected extends Domain.Event("UploadRejected", {
  workspaceId: WorkspaceId,
  reason: RejectionReason,
  key: Key,
  released: Schema.Int,
}) {}

/**
 * Report what the bucket holds for a file being checked. Sent by `Arrival`.
 * A file no longer being checked (expired, deleted, or already answered)
 * records nothing. Never refused.
 */
export class RecordArrival extends Domain.Command(
  "RecordArrival",
  {
    input: { assetId: MediaAssetId, arrival: Arrival },
    events: [UploadIncomplete, UploadStored, UploadRejected],
  },
  { description: "Reports what the bucket holds for a file being checked. Never refused." },
) {}
