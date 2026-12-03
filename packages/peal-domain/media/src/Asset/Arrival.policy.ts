import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Bucket } from "../Systems/Bucket.external.ts";
import { Asset } from "./Asset.aggregate.ts";
import { UploadFinished } from "./CompleteUpload.command.ts";
import { RecordArrival } from "./RecordArrival.command.ts";

/**
 * Whenever a client says a file's bytes are sent, ask the bucket what it
 * holds under the key, joining the parts first, and record the answer. A
 * run made twice asks twice and records once: the command id names the
 * event, and the file records an answer only while it is being checked.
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
    return Effect.fn(function* ({ source, event, envelope }) {
      const arrival = yield* bucket.inspect({
        key: event.key,
        byteSize: event.byteSize,
        parts: event.parts,
      });
      yield* (
        assets
          .send(RecordArrival.make({ assetId: source.id, arrival }), {
            commandId: `arrival:${source.id}:${envelope.seq}`,
          })
          // An earlier run recorded what it read of this arrival: the first stands.
          .pipe(Effect.catchTag("CommandIdReused", () => Effect.void))
      );
    });
  }),
);
