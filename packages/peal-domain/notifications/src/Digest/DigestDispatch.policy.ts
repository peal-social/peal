import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Preferences } from "../Preferences/Preferences.aggregate.ts";
import { digestIdOf } from "./Digest.id.ts";
import { DigestOpened } from "./OpenDigest.command.ts";
import { SendDigest } from "./SendDigest.saga.ts";

/** Whenever a week's digest opens, send it. The run is keyed by the person and the week, so it goes once. */
export class DigestDispatch extends Domain.Policy(
  "DigestDispatch",
  { from: Preferences, on: [DigestOpened] },
  { description: "Sends a person's weekly digest once it opens." },
) {}

export const DigestDispatchLive = DigestDispatch.toLayer(
  Effect.gen(function* () {
    const sends = yield* SendDigest;

    return Effect.fn(function* ({ source, event }) {
      yield* sends.start(digestIdOf(source.id, event.week), {
        userId: source.id,
        week: event.week,
      });
    });
  }),
);
