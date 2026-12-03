import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** A workspace's storage gave back a file's room. `usedAfter` is what it counts without it. */
export class RoomReleased extends Domain.Event("RoomReleased", {
  assetId: MediaAssetId,
  bytes: Schema.Int,
  usedAfter: Schema.Int,
}) {}

/**
 * Give back the room a file took: it was refused, it expired, or it was
 * deleted. Sent by `RoomRelease` once per file, under a command id that
 * names the file, so a redelivered event gives back nothing more. Never
 * refused.
 */
export class ReleaseRoom extends Domain.Command(
  "ReleaseRoom",
  {
    input: { workspaceId: WorkspaceId, assetId: MediaAssetId, bytes: Schema.Int },
    events: [RoomReleased],
  },
  {
    description:
      "Gives back the room a refused, expired or deleted file took in its workspace's storage.",
  },
) {}
