import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { PauseAsked } from "../Boost/PauseBoost.command.ts";
import { PauseId, Pausing } from "./Pausing.saga.ts";

/** Whenever a member asks to pause a boost, tell the network; one run per ask. */
export class Pauses extends Domain.Policy(
  "Pauses",
  { from: Boost, on: [PauseAsked] },
  { description: "Starts holding a boost's campaign once a member asks to pause it." },
) {}

export const PausesLive = Pauses.toLayer(
  Effect.gen(function* () {
    const pausing = yield* Pausing;

    return Effect.fn(function* ({ source, envelope }) {
      yield* pausing.start(PauseId.make(`${source.id}@${envelope.seq}`), { boostId: source.id });
    });
  }),
);
