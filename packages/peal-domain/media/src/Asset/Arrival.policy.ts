import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Bucket } from "../Systems/Bucket.external.ts";
import { Asset } from "./Asset.aggregate.ts";
import { UploadFinished } from "./CompleteUpload.command.ts";
import type { Key } from "./Key.ts";
import { RecordArrival } from "./RecordArrival.command.ts";
import type { AssetState } from "./State.ts";

const keepTheBytes = ({ reason }: { readonly reason: string }) =>
  Effect.logWarning(`media: bytes kept, the bucket's folder is ${reason}`);

const isGone = (state: AssetState) =>
  state._tag === "Expired" || state._tag === "Deleted" || state._tag === "Absent";

/**
 * Whenever a client says a file's bytes are sent, ask the bucket what it
 * holds under the key, joining the parts first, and record the answer. A
 * run made twice asks twice and records once: the command id names the
 * event, and the file records an answer only while it is being checked.
 *
 * If the file expired, was deleted, or was dropped before or while the
 * bucket was inspected, never leave an object materialized for it: skip
 * joining parts if already gone and clear its key (and any multipart upload)
 * so a race with `CloseUpload`/`Removal` or a retry after a crash never
 * orphans bytes in the bucket.
 */
export class Arrival extends Domain.Policy(
  "Arrival",
  { from: Asset, on: [UploadFinished] },
  { description: "Checks that a file's bytes reached the bucket as declared." },
) {}

export const ArrivalLive = Arrival.toLayer(
  Effect.gen(function* () {
    const assets = yield* Asset;
    const bucket = yield* Bucket;

    const clear = Effect.fn(function* (key: Key, parts: UploadFinished["parts"]) {
      if (parts !== null) {
        yield* bucket
          .abort({ key, uploadId: parts.uploadId })
          .pipe(Effect.catchTag("FolderNotOwned", keepTheBytes));
      }
      yield* bucket.remove({ key }).pipe(Effect.catchTag("FolderNotOwned", keepTheBytes));
    });
    return Effect.fn(function* ({ source, event, envelope }) {
      const before = yield* assets.get(source.id);
      if (isGone(before)) {
        yield* clear(event.key, event.parts);
        return;
      }
      if (before._tag !== "Pending" || !before.checking) return;

      const arrival = yield* bucket.inspect({
        key: event.key,
        byteSize: event.byteSize,
        parts: event.parts,
      });
      const recorded = yield* assets
        .send(RecordArrival.make({ assetId: source.id, arrival }), {
          commandId: `arrival:${source.id}:${envelope.seq}`,
        })
        .pipe(
          Effect.map((receipt) => receipt.events.length > 0),
          // An earlier run recorded what it read of this arrival: the first stands.
          Effect.catchTag("CommandIdReused", () => Effect.succeed(false)),
        );
      if (recorded) return;

      const after = yield* assets.get(source.id);
      if (isGone(after) && (arrival._tag === "Found" || event.parts !== null)) {
        yield* clear(event.key, event.parts);
      }
    });
  }),
);
