import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DeliveryCreated } from "./CreateDelivery.command.ts";
import { Deliver } from "./Deliver.saga.ts";
import { Delivery } from "./Delivery.aggregate.ts";
import { runIdOf } from "./Delivery.id.ts";
import { DeliveryResent } from "./DeliveryResent.event.ts";

/**
 * Whenever a delivery is created or resent, start the run of attempts. A
 * run is keyed by the delivery and its run number, so a policy that runs
 * twice starts each run once.
 */
export class Dispatch extends Domain.Policy(
  "Dispatch",
  { from: Delivery, on: [DeliveryCreated, DeliveryResent] },
  { description: "Starts the attempts of each delivery created, and of each delivery resent." },
) {}

export const DispatchLive = Dispatch.toLayer(
  Effect.gen(function* () {
    const runs = yield* Deliver;

    return Effect.fn(function* ({ source, event }) {
      const run = event._tag === "DeliveryResent" ? event.run : 1;
      const delayMillis = event._tag === "DeliveryResent" ? event.delayMillis : 0;
      yield* runs.start(runIdOf(source.id, run), { deliveryId: source.id, run, delayMillis });
    });
  }),
);
