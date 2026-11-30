import * as Domain from "@alchemy.run/domain";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Schema from "effect/Schema";
import { Key } from "./Key.ts";
import { UploadId } from "./State.ts";

/**
 * The window closed before the bytes were stored: the file is gone, its key
 * and any multipart upload are cleared from the bucket next, and its
 * workspace gets back `released` bytes of room.
 */
export class UploadExpired extends Domain.Event("UploadExpired", {
  workspaceId: WorkspaceId,
  key: Key,
  uploadId: Schema.NullOr(UploadId),
  released: Schema.Int,
}) {}

/**
 * The window closed on a file refused or deleted before it: a request
 * signed earlier may have put bytes under its key since, so the key is
 * cleared once more. After this no request signed for it works.
 */
export class UploadWindowClosed extends Domain.Event("UploadWindowClosed", { key: Key }) {}

/**
 * The deadline of an upload, scheduled when the file is declared: a file
 * still pending expires; a refused or deleted one has its key cleared once
 * more; a stored one records nothing. Never refused, so it can be scheduled.
 */
export class CloseUpload extends Domain.Command(
  "CloseUpload",
  {
    input: { assetId: MediaAssetId },
    events: [UploadExpired, UploadWindowClosed],
  },
  { description: "Closes an upload's window: a file still pending expires. Never refused." },
) {}
