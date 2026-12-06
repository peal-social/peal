import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity } from "effect/workflow";
import { networkAccountOf } from "../AdAccount/AdAccount.id.ts";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { BoostId } from "../Boost/Boost.id.ts";
import { isOver } from "../Boost/BoostState.ts";
import { callsOf } from "./Calls.ts";
import { Gate } from "./Gate.ts";
import { Network } from "./Network.external.ts";

/** One stop a member asked: `<boost>@<the position of its StopAsked>`, so asking again after a stop the network did not confirm runs again. */
export const StopId = Schema.String.pipe(Schema.brand("StopId"));
export type StopId = typeof StopId.Type;

/**
 * Tells the network to hold a boost's campaign paused, once a member asked
 * to stop it: the request is recorded before it leaves (`StartCall`) and
 * its end after (`EndCall`), which stops the boost once the network
 * confirms, or leaves it as it was, still counted, when the network cannot
 * say. A run cut short after the request left reads the campaign's state
 * back rather than assume.
 */
export class Stopping extends Domain.Saga(
  "Stopping",
  { key: StopId, input: { boostId: BoostId } },
  {
    description: "Holds a boost's campaign paused at the network, once a member asked to stop it.",
  },
) {}

export const StoppingLive = Stopping.toLayer(
  Effect.gen(function* () {
    const boosts = yield* Boost;
    const network = yield* Network;
    const gate = yield* Gate;

    return Effect.fn(function* ({ key, boostId }) {
      const { settlePending, start, sent } = callsOf(boostId, `Stopping/${key}`, {
        boosts,
        network,
        gate,
      });
      yield* Activity.make({
        name: "pause",
        execute: Effect.gen(function* () {
          const s = yield* boosts.get(boostId);
          if (s._tag !== "Asked" || s.stopAsked === null || isOver(s.status)) return;
          if ((yield* settlePending(s)) !== undefined) return;
          const campaignId = s.objects.campaignId;
          if (campaignId === null) return;
          const call = yield* start(s, "pause", "stop");
          if (call._tag === "Stop") return;
          const account = networkAccountOf(s.order.adAccountId);
          const pause = network.setRunning({
            networkAccountId: account,
            adAccountId: s.order.adAccountId,
            objectId: campaignId,
            running: false,
          });
          yield* sent(s, call.seq, "pause", pause, () => campaignId);
        }).pipe(
          // A command applied before under its id: the boost is where that left it.
          Effect.catchTag("CommandIdReused", () => Effect.void),
        ),
      });
    });
  }),
);
