import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Bucket } from "../Systems/Bucket.external.ts";
import { Asset } from "./Asset.aggregate.ts";
import { UploadCreated } from "./CreateUpload.command.ts";
import { RecordParts } from "./RecordParts.command.ts";

/**
 * Whenever a file is declared to go in parts, have the bucket open its
 * multipart upload and keep its id. The intent is recorded before the bucket
 * is touched. A run made twice opens two uploads: the file keeps the first
 * it recorded (the command id names the file, so a second run gets the
 * first run's reply), and the run whose upload was not kept aborts it, as
 * it does when the file was deleted or expired meanwhile. A crash between
 * opening and recording leaves an upload nobody records: the run made again
 * opens and keeps another, and the bucket's lifecycle rule aborts uploads
 * left open for a day.
 */
export class Opening extends Domain.Policy(
  "Opening",
  { from: Asset, on: [UploadCreated] },
  { description: "Opens a large file's multipart upload in the bucket and keeps its id." },
) {}

export const OpeningLive = Opening.toLayer(
  Effect.gen(function* () {
    const assets = yield* Asset;
    const bucket = yield* Bucket;

    return Effect.fn(function* ({ source, event }) {
      if (event.plan._tag !== "Multipart") return;
      const { uploadId } = yield* bucket.open({ key: event.key, contentType: event.contentType });
      const recorded = yield* assets
        .send(RecordParts.make({ assetId: source.id, uploadId }), {
          commandId: `parts:${source.id}`,
        })
        .pipe(
          Effect.map((receipt) => receipt.reply.uploadId),
          // An earlier run recorded the upload it opened: this one is left over.
          Effect.catchTag("CommandIdReused", () => Effect.succeed(null)),
        );
      if (recorded === uploadId) return;
      yield* bucket
        .abort({ key: event.key, uploadId })
        .pipe(
          Effect.catchTag("FolderNotOwned", ({ reason }) =>
            Effect.logWarning(`media: an upload left open, folder ${reason}`),
          ),
        );
    });
  }),
);
