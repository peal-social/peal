import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Schema from "effect/Schema";
import { AssetNotFound } from "./AssetNotFound.rejection.ts";
import { Holder } from "./Holder.ts";
import { Key } from "./Key.ts";
import { UploadId } from "./State.ts";

/** Posts or articles on their way hold the file: they would go out without it. */
export class InUse extends Domain.Rejection(
  "InUse",
  { assetId: MediaAssetId, holders: Schema.Array(Holder) },
  {
    httpApiStatus: 409,
    description:
      "Posts scheduled or publishing, or articles on their way, show this file (`holders`). Unschedule them or take the file out first.",
  },
) {}

/**
 * A member deleted a file: its bytes, and its multipart upload if one is
 * open, are cleared from the bucket next, drafts that show it lose it, and
 * its workspace gets back `released` bytes of room.
 */
export class AssetDeleted extends Domain.Event("AssetDeleted", {
  workspaceId: WorkspaceId,
  key: Key,
  uploadId: Schema.NullOr(UploadId),
  released: Schema.Int,
}) {}

/**
 * Delete a file, at any status. Refused while a post scheduled or publishing,
 * or an article on its way, holds it; drafts that show it lose it.
 */
export class DeleteAsset extends Domain.Command(
  "DeleteAsset",
  {
    middleware: [Session, Audited],
    input: { assetId: MediaAssetId, workspaceId: WorkspaceId },
    events: [AssetDeleted],
    rejects: [MissingPermission, AssetNotFound, InUse],
  },
  {
    description:
      "Deletes a file and its bytes. Refused while a post scheduled or publishing, or an article on its way, shows it; drafts that show it lose it. Needs media:delete.",
  },
) {}
