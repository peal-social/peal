import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Boost } from "./Boost.aggregate.ts";
import { CompleteBoost } from "./CompleteBoost.command.ts";
import { BoostRequested } from "./RequestBoost.command.ts";

/**
 * Whenever a boost is asked, arm its end: `CompleteBoost` at the end of its
 * run, under one command id per boost. No sweep scans for boosts past
 * their end.
 */
export class Ending extends Domain.Policy(
  "Ending",
  { from: Boost, on: [BoostRequested] },
  { description: "Arms the end of each boost's run." },
) {}

export const EndingLive = Ending.toLayer(
  Effect.gen(function* () {
    const boosts = yield* Boost;

    return Effect.fn(function* ({ source, event }) {
      yield* boosts.schedule(CompleteBoost.make({ boostId: source.id }), {
        at: event.order.endsAt,
        commandId: `complete:${source.id}`,
      });
    });
  }),
);
