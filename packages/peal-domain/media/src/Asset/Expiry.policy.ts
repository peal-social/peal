import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Asset } from "./Asset.aggregate.ts";
import { CloseUpload } from "./CloseUpload.command.ts";
import { UploadCreated } from "./CreateUpload.command.ts";

/**
 * Whenever a file is declared, arm the end of its upload window: no sweep
 * looks for uploads left pending. The command id names the file, so a
 * redelivered event arms nothing new.
 */
export class Expiry extends Domain.Policy(
  "Expiry",
  { from: Asset, on: [UploadCreated] },
  { description: "Schedules the end of a declared file's upload window." },
) {}

export const ExpiryLive = Expiry.toLayer(
  Effect.gen(function* () {
    const assets = yield* Asset;

    return Effect.fn(function* ({ source, event }) {
      yield* assets.schedule(CloseUpload.make({ assetId: source.id }), {
        at: event.windowEndsAt,
        commandId: `close:${source.id}`,
      });
    });
  }),
);
