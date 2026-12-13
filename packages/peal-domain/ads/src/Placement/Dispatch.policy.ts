import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { BoostRequested } from "../Boost/RequestBoost.command.ts";
import { Placement } from "./Placement.saga.ts";

/**
 * Whenever a boost is asked, place it. The run is keyed by the boost, so a
 * policy that runs twice starts one placement; and it starts from the
 * event, so a boost counted against its ceiling is always placed, or failed.
 */
export class Dispatch extends Domain.Policy(
  "Dispatch",
  { from: Boost, on: [BoostRequested] },
  { description: "Starts placing each boost once it is asked." },
) {}

export const DispatchLive = Dispatch.toLayer(
  Effect.gen(function* () {
    const placements = yield* Placement;

    return Effect.fn(function* ({ source }) {
      yield* placements.start(source.id, {});
    });
  }),
);
