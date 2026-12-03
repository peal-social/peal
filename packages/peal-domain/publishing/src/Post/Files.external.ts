import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * The file is not one the post can hold: gone, another workspace's, not
 * ready yet, or audio. The post keeps its time; when it is due, the gate
 * refuses the part with the file (`mediaRemoved`).
 */
export class FileUnavailable extends Domain.Rejection("FileUnavailable", {
  assetId: MediaAssetId,
}) {}

const Args = {
  assetId: MediaAssetId,
  workspaceId: WorkspaceId,
  postId: PostId,
  /** The event that asked, as `<stream>:<seq>`: the call's id, so a second run asks once. */
  occurrence: Schema.String,
};

/**
 * The media model, as publishing needs it: a post on its way holds the
 * files it shows, so none is deleted under it, and lets them go once it
 * stopped going out. The server implements it with the media model's
 * internal Api (`HoldAsset`, `ReleaseAsset`). Each call is safe to make
 * twice: holding a file held, or releasing one let go, does nothing.
 */
export class Files extends Domain.ExternalSystem(
  "Files",
  {
    hold: { args: Args, error: FileUnavailable },
    release: { args: Args },
  },
  {
    description:
      "The media model's files, held by a post while it is on its way, and let go after.",
  },
) {}
