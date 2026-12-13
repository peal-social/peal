import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Delivery } from "./Delivery.aggregate.ts";
import { DropDelivery } from "./DropDelivery.rewrite.ts";
import { DeliveryExpired } from "./ExpireDelivery.command.ts";

/** Whenever a delivery expires, remove it. The rewrite id names it, so a redelivered event rewrites once. */
export class DeliveryRemoval extends Domain.Policy(
  "DeliveryRemoval",
  { from: Delivery, on: [DeliveryExpired] },
  { description: "Removes a delivery once it has expired." },
) {}

export const DeliveryRemovalLive = DeliveryRemoval.toLayer(
  Effect.gen(function* () {
    const deliveries = yield* Delivery;

    return Effect.fn(function* ({ source }) {
      yield* deliveries
        .rewrite(source, DropDelivery.make(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
