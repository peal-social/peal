import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { Event } from "../Event/Event.aggregate.ts";
import { RetainEvent } from "../Event/RetainEvent.command.ts";
import { retention } from "../Limits.ts";
import { DeliveryCreated } from "./CreateDelivery.command.ts";
import { Delivery } from "./Delivery.aggregate.ts";
import { DeliveryResent } from "./DeliveryResent.event.ts";
import { ExpireDelivery } from "./ExpireDelivery.command.ts";
import { AttemptRecorded, DeliveryAbandoned } from "./RecordAttempt.command.ts";

/**
 * Whenever a delivery is created or resent, arm its deadline `retention`
 * after its latest run started and advance its event's monotonic retention
 * deadline (`RetainEvent`) so the event outlives every delivery of it.
 * Also re-arms `ExpireDelivery` when a delivery reaches a terminal state
 * (`AttemptRecorded` terminal or `DeliveryAbandoned`), so an `ExpireDelivery`
 * that fired and was ignored while `Pending` is never lost. Events from
 * superseded runs are ignored so redeliveries never pull deadlines backwards.
 */
export class Retention extends Domain.Policy(
  "Retention",
  { from: Delivery, on: [DeliveryCreated, DeliveryResent, AttemptRecorded, DeliveryAbandoned] },
  {
    description:
      "Schedules the end of a delivery and extends its event's retention, 30 days after its last run started.",
  },
) {}

export const RetentionLive = Retention.toLayer(
  Effect.gen(function* () {
    const deliveries = yield* Delivery;
    const events = yield* Event;

    return Effect.fn(function* ({ source, event }) {
      const delivery = yield* deliveries.get(source);
      if (delivery._tag !== "Open" || delivery.expired) return;

      let eventRun: number;
      if (event._tag === "DeliveryCreated") {
        eventRun = 1;
      } else if (event._tag === "AttemptRecorded") {
        eventRun = event.attempt.run;
      } else {
        eventRun = event.run;
      }
      // Ignore redelivered events from superseded runs so deadlines never move backwards.
      if (delivery.run !== eventRun) return;

      // Intermediate failed attempts keep the delivery pending; re-arm only once terminal.
      if (event._tag === "AttemptRecorded" && event.status._tag === "Pending") return;
      if (
        (event._tag === "AttemptRecorded" || event._tag === "DeliveryAbandoned") &&
        delivery.status._tag === "Pending"
      ) {
        return;
      }

      const at = DateTime.addDuration(delivery.lastRunAt ?? delivery.createdAt, retention);
      yield* deliveries.schedule(ExpireDelivery.make({ deliveryId: source.id }), {
        at,
        commandId: `expire:${source.id}`,
      });

      if (event._tag !== "DeliveryCreated" && event._tag !== "DeliveryResent") return;

      const currentEvent = yield* events.get(delivery.eventId);
      if (currentEvent._tag !== "Published" || currentEvent.expired) return;
      if (
        currentEvent.retainUntil !== undefined &&
        !DateTime.isLessThan(currentEvent.retainUntil, at)
      ) {
        return;
      }

      yield* events
        .send(RetainEvent.make({ eventId: delivery.eventId, until: at }), {
          commandId: `retain:${source.id}:${eventRun}`,
        })
        .pipe(Effect.catchTag("CommandIdReused", () => Effect.void));
    });
  }),
);
