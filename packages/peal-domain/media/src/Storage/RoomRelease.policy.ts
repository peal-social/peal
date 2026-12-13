import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Asset } from "../Asset/Asset.aggregate.ts";
import { UploadExpired } from "../Asset/CloseUpload.command.ts";
import { AssetDeleted } from "../Asset/DeleteAsset.command.ts";
import { UploadRejected } from "../Asset/RecordArrival.command.ts";
import { ReleaseRoom } from "./ReleaseRoom.command.ts";
import { Storage } from "./Storage.aggregate.ts";

/**
 * Whenever a file stops counting (refused, expired or deleted), its
 * workspace's storage gives its room back. A file gives back once in its
 * life, so the command id names the file. Until this runs the storage
 * counts a little more than it holds, never less.
 */
export class RoomRelease extends Domain.Policy(
  "RoomRelease",
  { from: Asset, on: [UploadRejected, UploadExpired, AssetDeleted] },
  {
    description: "Gives a refused, expired or deleted file's room back to its workspace's storage.",
  },
) {}

export const RoomReleaseLive = RoomRelease.toLayer(
  Effect.gen(function* () {
    const storages = yield* Storage;

    return Effect.fn(function* ({ source, event }) {
      if (event.released <= 0) return;
      yield* storages
        .send(
          ReleaseRoom.make({
            workspaceId: event.workspaceId,
            assetId: source.id,
            bytes: event.released,
          }),
          { commandId: `release:${source.id}` },
        )
        .pipe(
          // The id was applied when the policy first ran: the room is released.
          Effect.catchTag("CommandIdReused", () => Effect.void),
        );
    });
  }),
);
