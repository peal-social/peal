import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AssetNotFound } from "./AssetNotFound.rejection.ts";
import { Holder } from "./Holder.ts";
import { Status } from "./State.ts";

/** The file cannot go to a platform: it is not ready, or it is audio, which no platform takes. */
export class NotPublishable extends Domain.Rejection(
  "NotPublishable",
  { assetId: MediaAssetId, reason: Schema.Literals(["notReady", "audio"]), status: Status },
  {
    httpApiStatus: 409,
    description: "The file is not ready, or is audio, which no platform takes.",
  },
) {}

/** A post or an article on its way now holds the file. */
export class AssetHeld extends Domain.Event("AssetHeld", { holder: Holder }) {}

/**
 * Keep a file from being deleted while a post or an article is on its way
 * with it. Publishing sends it when a post is scheduled, articles when one
 * is; the file must be ready, of the holder's workspace, and not audio. A
 * holder that holds it already records nothing. The file and the deletion
 * are decided one at a time, so a file is never deleted under a post that
 * was just scheduled, and never held once deleted.
 */
export class HoldAsset extends Domain.Command(
  "HoldAsset",
  {
    input: { assetId: MediaAssetId, workspaceId: WorkspaceId, holder: Holder },
    events: [AssetHeld],
    rejects: [AssetNotFound, NotPublishable],
  },
  {
    description:
      "Keeps a ready file of the workspace from being deleted while a post or an article is on its way with it. Refused for a file not found in the workspace, not ready, or audio.",
  },
) {}
