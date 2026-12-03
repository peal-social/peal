import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { Event } from "../Event/Event.aggregate.ts";
import { ExpireEvent } from "../Event/ExpireEvent.command.ts";
import { retention } from "../Limits.ts";
import { DeliveryCreated } from "./CreateDelivery.command.ts";
import { Delivery } from "./Delivery.aggregate.ts";
import { DeliveryResent } from "./DeliveryResent.event.ts";
import { ExpireDelivery } from "./ExpireDelivery.command.ts";

/**
 * Whenever a delivery is created or resent, arm its deadline and its
 * event's, `retention` after: no cron sweeps the log. Arming again under
 * the same command id replaces the deadline, so the last run decides, and
 * an event outlives every delivery of it.
 */
export class Retention extends Domain.Policy(
  "Retention",
  { from: Delivery, on: [DeliveryCreated, DeliveryResent] },
  {
    description:
      "Schedules the end of a delivery and of its event, 30 days after its last run started.",
  },
) {}

export const RetentionLive = Retention.toLayer(
  Effect.gen(function* () {
    const deliveries = yield* Delivery;
    const events = yield* Event;
    return Effect.fn(function* ({ source, envelope }) {
      const delivery = yield* deliveries.get(source);
      if (delivery._tag !== "Open") return;
      const at = DateTime.addDuration(envelope.at, retention);
      yield* deliveries.schedule(ExpireDelivery.make({ deliveryId: source.id }), {
        at,
        commandId: `expire:${source.id}`,
      });
      yield* events.schedule(ExpireEvent.make({ eventId: delivery.eventId }), {
        at,
        commandId: `expire:${delivery.eventId}`,
      });
    });
  }),
);
