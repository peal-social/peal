import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AssetNotFound } from "./AssetNotFound.rejection.ts";
import { ByteSize, ContentType } from "./Format.ts";
import { Key } from "./Key.ts";
import { ProbeState, RejectionReason, Status, UploadId } from "./State.ts";

/** The upload's window closed before its bytes were checked: declare the file again. */
export class AssetExpired extends Domain.Rejection(
  "AssetExpired",
  { assetId: MediaAssetId },
  {
    httpApiStatus: 410,
    description: "The upload was not finished in time. Declare the file again.",
  },
) {}

/** The stored file was not the one declared, and was deleted. */
export class AssetRejected extends Domain.Rejection(
  "AssetRejected",
  { assetId: MediaAssetId, reason: RejectionReason },
  {
    httpApiStatus: 422,
    description: "The stored file was not the one declared (`reason`), and was deleted.",
  },
) {}

/** The client says the bytes are sent: the bucket is asked whether they arrived as declared. */
export class UploadFinished extends Domain.Event("UploadFinished", {
  key: Key,
  contentType: ContentType,
  byteSize: ByteSize,
  /** The multipart upload to join first, with its part size; null for a single request. */
  parts: Schema.NullOr(Schema.Struct({ uploadId: UploadId, partSize: Schema.Int })),
}) {}

/** A stored file the probe could not read yet is read again. */
export class ProbeRequested extends Domain.Event("ProbeRequested", {
  key: Key,
  contentType: ContentType,
}) {}

/**
 * Say the bytes are sent. Peal then checks, outside this command, that the
 * bucket holds the declared size and type (joining the parts first), and
 * probes the file; the file's `Details` follow it to `ready`. Safe to send
 * again, also while a check runs: a file being checked or already stored
 * records nothing, and one whose probe failed for a reason that may pass is
 * probed again.
 */
export class CompleteUpload extends Domain.Command(
  "CompleteUpload",
  {
    middleware: [Session, Audited],
    input: { assetId: MediaAssetId, workspaceId: WorkspaceId },
    events: [UploadFinished, ProbeRequested],
    rejects: [MissingPermission, AssetNotFound, AssetExpired, AssetRejected],
    reply: { status: Status, probe: Schema.NullOr(ProbeState) },
  },
  {
    description:
      "Says the file's bytes are sent. Peal checks that the bucket holds the declared size and type, then probes the file: its status goes from checking to uploaded to ready. Safe to send again; a file whose probe failed for a reason that may pass is probed again. Needs media:upload.",
  },
) {}
