import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { StopAsked } from "../Boost/StopBoost.command.ts";
import { StopId, Stopping } from "./Stopping.saga.ts";

/**
 * Whenever a member asks to stop a boost that may run, tell the network.
 * The run is keyed by the boost and the event's position, so a policy that
 * runs twice starts one run, and a stop asked again starts another.
 */
export class Stops extends Domain.Policy(
  "Stops",
  { from: Boost, on: [StopAsked] },
  { description: "Starts holding a boost's campaign paused once a member asks to stop it." },
) {}

export const StopsLive = Stops.toLayer(
  Effect.gen(function* () {
    const stopping = yield* Stopping;

    return Effect.fn(function* ({ source, envelope }) {
      yield* stopping.start(StopId.make(`${source.id}@${envelope.seq}`), { boostId: source.id });
    });
  }),
);
