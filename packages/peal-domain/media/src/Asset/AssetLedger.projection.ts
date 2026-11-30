import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Asset } from "./Asset.aggregate.ts";
import { AssetIndex } from "./AssetIndex.ts";
import { UploadExpired } from "./CloseUpload.command.ts";
import { UploadCreated } from "./CreateUpload.command.ts";
import { AssetDeleted } from "./DeleteAsset.command.ts";
import { UploadRejected, UploadStored } from "./RecordArrival.command.ts";
import { AssetReady } from "./RecordProbe.command.ts";

/** Every workspace's files, one row each, in the index outside the model. */
export class AssetLedger extends Domain.Projection(
  "AssetLedger",
  {
    from: [Asset],
    key: Asset,
    on: [UploadCreated, UploadStored, AssetReady, UploadRejected, UploadExpired, AssetDeleted],
  },
  { description: "Every workspace's files and where each stands, for the list." },
) {}

/**
 * Writes each file's row and moves it along; one file's events arrive in
 * order, so a replay ends where the first run did.
 */
export const AssetLedgerLive = AssetLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* AssetIndex;
    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event, envelope } of batch) {
          switch (event._tag) {
            case "UploadCreated":
              yield* index.insert({
                assetId: key.id,
                workspaceId: event.workspaceId,
                contentType: event.contentType,
                byteSize: event.byteSize,
                status: "pending",
                createdAt: envelope.at,
              });
              break;
            case "UploadStored":
              yield* index.setStatus(key.id, "uploaded");
              break;
            case "AssetReady":
              yield* index.setStatus(key.id, "ready");
              break;
            case "UploadRejected":
              yield* index.setStatus(key.id, "rejected");
              break;
            case "UploadExpired":
            case "AssetDeleted":
              yield* index.remove(key.id);
              break;
          }
        }
      }),
    };
  }),
  { batch: { size: 100, wait: "1 second" } },
);
