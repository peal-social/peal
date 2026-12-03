import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { UploadId } from "./State.ts";

/** The bucket opened the multipart upload a file's parts go to. */
export class PartsOpened extends Domain.Event("PartsOpened", { uploadId: UploadId }) {}

/**
 * Keep the multipart upload the bucket opened for a pending file, so its
 * parts can be signed. Sent by `Opening`. A file that has one already, or
 * is no longer pending, keeps what it has: the reply names the upload in
 * force, and `Opening` aborts its own when it is another. Never refused.
 */
export class RecordParts extends Domain.Command(
  "RecordParts",
  {
    input: { assetId: MediaAssetId, uploadId: UploadId },
    events: [PartsOpened],
    reply: { uploadId: Schema.NullOr(UploadId) },
  },
  {
    description: "Keeps the multipart upload the bucket opened for a pending file. Never refused.",
  },
) {}
