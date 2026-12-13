import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Asset } from "../Asset/Asset.aggregate.ts";
import { AssetIndex } from "../Asset/AssetIndex.ts";
import { DropAsset } from "../Asset/DropAsset.rewrite.ts";
import { Bucket } from "../Systems/Bucket.external.ts";
import { FolderErased } from "./EraseFolder.command.ts";
import { Storage } from "./Storage.aggregate.ts";

/**
 * Whenever a workspace is erased, empty its folder in the bucket. The event
 * is the to-do: a bucket that fails after the erasure is recorded gets the
 * call again until the folder is empty. A folder this database does not own
 * keeps its files. Then each file the index still lists for it is removed
 * (`DropAsset`, named after it), with the name it came with and its
 * description; the index and the views follow.
 */
export class FolderRemoval extends Domain.Policy(
  "FolderRemoval",
  { from: Storage, on: [FolderErased] },
  { description: "Empties an erased workspace's folder in the bucket." },
) {}

export const FolderRemovalLive = FolderRemoval.toLayer(
  Effect.gen(function* () {
    const bucket = yield* Bucket;
    const assets = yield* Asset;
    const index = yield* AssetIndex;

    return Effect.fn(function* ({ source }) {
      yield* bucket
        .empty({ workspaceId: source.id })
        .pipe(
          Effect.catchTag("FolderNotOwned", ({ reason }) =>
            Effect.logWarning(
              `media: an erased workspace's files kept, the bucket's folder is ${reason}`,
            ),
          ),
        );
      // Each rewrite takes the file off the index: the first page, until it comes back empty.
      for (;;) {
        const page = yield* index.page(source.id, Option.none(), {
          after: Option.none(),
          take: 200,
        });
        if (page.entries.length === 0) return;
        for (const row of page.entries) {
          yield* assets
            .rewrite(row.assetId, DropAsset.make(), { rewriteId: `drop:${row.assetId}` })
            .pipe(Effect.flatMap(assets.rewritten), Effect.orDie);
        }
      }
    });
  }),
);
