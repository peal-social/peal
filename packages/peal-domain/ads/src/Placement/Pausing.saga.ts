import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity } from "effect/workflow";
import { networkAccountOf } from "../AdAccount/AdAccount.id.ts";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { BoostId } from "../Boost/Boost.id.ts";
import { callsOf } from "./Calls.ts";
import { Gate } from "./Gate.ts";
import { Network } from "./Network.external.ts";

/** One pause a member asked: `<boost>@<the position of its PauseAsked>`. */
export const PauseId = Schema.String.pipe(Schema.brand("PauseId"));
export type PauseId = typeof PauseId.Type;

/**
 * Tells the network to hold a running boost's campaign, once a member asked
 * to pause it: the request recorded before it leaves (`StartCall`) and its
 * end after (`EndCall`), which pauses the boost once the network confirms,
 * or leaves it running, counted, when it cannot. A run cut short after the
 * request left reads the campaign's state back rather than assume.
 */
export class Pausing extends Domain.Saga(
  "Pausing",
  { key: PauseId, input: { boostId: BoostId } },
  { description: "Holds a boost's campaign at the network, once a member asked to pause it." },
) {}

export const PausingLive = Pausing.toLayer(
  Effect.gen(function* () {
    const boosts = yield* Boost;
    const network = yield* Network;
    const gate = yield* Gate;

    return Effect.fn(function* ({ key, boostId }) {
      const { settlePending, start, sent } = callsOf(boostId, `Pausing/${key}`, {
        boosts,
        network,
        gate,
      });
      yield* Activity.make({
        name: "pause",
        execute: Effect.gen(function* () {
          const s = yield* boosts.get(boostId);
          if (s._tag !== "Asked" || s.pauseAsked === null || s.stopAsked !== null) return;
          if ((yield* settlePending(s)) !== undefined) return;
          const campaignId = s.objects.campaignId;
          if (campaignId === null) return;
          const call = yield* start(s, "pause", "pause");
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
