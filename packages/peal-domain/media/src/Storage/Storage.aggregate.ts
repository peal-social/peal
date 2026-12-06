import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { RoomTaken } from "../Asset/CreateUpload.command.ts";
import { EraseFolder, FolderErased } from "./EraseFolder.command.ts";
import { ReleaseRoom, RoomReleased } from "./ReleaseRoom.command.ts";

/**
 * What one workspace's files count against its storage: every file pending,
 * uploaded or ready, a pending one from the moment it is declared. Room is
 * taken with the file, in one decision (`Creation`), so two uploads can
 * never both take the last room; it is given back once the file is
 * refused, expires or is deleted.
 */
export class Storage extends Domain.Aggregate(
  "Storage",
  {
    id: WorkspaceId,
    state: Schema.Struct({ used: Schema.Int, erased: Schema.Boolean }),
    initial: { used: 0, erased: false },
    events: [RoomTaken],
    commands: [ReleaseRoom, EraseFolder],
    keyOf: (command) => command.workspaceId,
    decide: {
      ReleaseRoom: (s, cmd) =>
        s.erased || cmd.bytes <= 0
          ? []
          : [
              RoomReleased.make({
                assetId: cmd.assetId,
                bytes: cmd.bytes,
                usedAfter: Math.max(0, s.used - cmd.bytes),
              }),
            ],
      EraseFolder: (s) => (s.erased ? [] : [FolderErased.make()]),
    },
    evolve: {
      RoomTaken: (s, e) => ({ ...s, used: e.usedAfter }),
      RoomReleased: (s, e) => ({ ...s, used: e.usedAfter }),
      FolderErased: () => ({ used: 0, erased: true }),
    },
    invariants: {
      NeverNegative: (s) => s.used >= 0,
      ErasedHoldsNothing: (s) => !s.erased || s.used === 0,
    },
  },
  { description: "What one workspace's files count against its storage." },
) {}
