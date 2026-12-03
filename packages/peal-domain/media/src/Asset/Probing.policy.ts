import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Probe } from "../Systems/Probe.external.ts";
import { Asset } from "./Asset.aggregate.ts";
import { ProbeRequested } from "./CompleteUpload.command.ts";
import { UploadStored } from "./RecordArrival.command.ts";
import { RecordProbe } from "./RecordProbe.command.ts";

/**
 * Whenever a file is stored, or asked to be probed again, read it and
 * record what was read. It runs outside any request, so a slow probe keeps
 * no client waiting and no client is told to retry: a file is read once at
 * a time, and the adapter caps how many the server reads at once.
 */
export class Probing extends Domain.Policy(
  "Probing",
  { from: Asset, on: [UploadStored, ProbeRequested] },
  { description: "Probes a stored file and records what it read." },
) {}

export const ProbingLive = Probing.toLayer(
  Effect.gen(function* () {
    const assets = yield* Asset;
    const probe = yield* Probe;
    return Effect.fn(function* ({ source, event, envelope }) {
      const reading = yield* probe.read({ key: event.key, contentType: event.contentType });
      yield* (
        assets
          .send(RecordProbe.make({ assetId: source.id, reading }), {
            commandId: `probe:${source.id}:${envelope.seq}`,
          })
          // An earlier run recorded its own reading of this file: the first stands.
          .pipe(Effect.catchTag("CommandIdReused", () => Effect.void))
      );
    });
  }),
);
