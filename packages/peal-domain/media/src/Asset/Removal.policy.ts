import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Bucket } from "../Systems/Bucket.external.ts";
import { Asset } from "./Asset.aggregate.ts";
import { UploadExpired, UploadWindowClosed } from "./CloseUpload.command.ts";
import { AssetDeleted } from "./DeleteAsset.command.ts";
import { UploadRejected } from "./RecordArrival.command.ts";

const keepTheBytes = ({ reason }: { readonly reason: string }) =>
  Effect.logWarning(`media: bytes kept, the bucket's folder is ${reason}`);

/**
 * Whenever a file is refused, expires, is deleted, or its window closes
 * after it was, clear its key in the bucket, aborting its multipart upload
 * first if one is open. The event is recorded before the bucket is touched,
 * and a run that fails is made again, so the bytes always go once the
 * record says so; clearing twice is harmless. A folder this database does
 * not own keeps its bytes.
 */
export class Removal extends Domain.Policy(
  "Removal",
  { from: Asset, on: [UploadRejected, UploadExpired, AssetDeleted, UploadWindowClosed] },
  { description: "Clears a refused, expired or deleted file's key in the bucket." },
) {}

export const RemovalLive = Removal.toLayer(
  Effect.gen(function* () {
    const bucket = yield* Bucket;

    return Effect.fn(function* ({ event }) {
      if (
        (event._tag === "UploadExpired" || event._tag === "AssetDeleted") &&
        event.uploadId !== null
      ) {
        yield* bucket
          .abort({ key: event.key, uploadId: event.uploadId })
          .pipe(Effect.catchTag("FolderNotOwned", keepTheBytes));
      }
      yield* bucket
        .remove({ key: event.key })
        .pipe(Effect.catchTag("FolderNotOwned", keepTheBytes));
    });
  }),
);
