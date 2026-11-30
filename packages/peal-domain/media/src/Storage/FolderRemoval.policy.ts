import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Bucket } from "../Systems/Bucket.external.ts";
import { FolderErased } from "./EraseFolder.command.ts";
import { Storage } from "./Storage.aggregate.ts";

/**
 * Whenever a workspace is erased, empty its folder in the bucket. The event
 * is the to-do: a bucket that fails after the erasure is recorded gets the
 * call again until the folder is empty. A folder this database does not own
 * keeps its files.
 */
export class FolderRemoval extends Domain.Policy(
  "FolderRemoval",
  { from: Storage, on: [FolderErased] },
  { description: "Empties an erased workspace's folder in the bucket." },
) {}

export const FolderRemovalLive = FolderRemoval.toLayer(
  Effect.gen(function* () {
    const bucket = yield* Bucket;
    return Effect.fn(function* ({ source }) {
      yield* bucket
        .empty({ workspaceId: source.id })
        .pipe(
          Effect.catchTag("FolderNotOwned", ({ reason }) =>
            Effect.logWarning(`media: an erased workspace's files kept, the bucket's folder is ${reason}`),
          ),
        );
    });
  }),
);
