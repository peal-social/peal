import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity, DurableClock } from "effect/workflow";
import { Endpoint } from "../Endpoint/Endpoint.aggregate.ts";
import { bodyOf } from "../Event/Body.ts";
import { Event } from "../Event/Event.aggregate.ts";
import { Receivers } from "../Receivers.external.ts";
import { Delivery } from "./Delivery.aggregate.ts";
import { DeliveryId, RunId } from "./Delivery.id.ts";
import { Made, Next, RecordAttempt } from "./RecordAttempt.command.ts";

/** How an attempt step ended: something to record, or nothing left to do. */
const Attempted = Schema.Union([
  Schema.TaggedStruct("Made", { made: Made }),
  Schema.TaggedStruct("Over", {}),
]);
type Attempted = typeof Attempted.Type;

/**
 * Makes the attempts of one run of one delivery. Its steps are the
 * persisted contract:
 *
 * 1. `start` waits the run's `delayMillis` (a resend by the many spaces
 *    its runs out), durably.
 * 2. `attempt/<n>` reads the delivery, its endpoint and its event as they
 *    are now. A run that is over or replaced does nothing. An endpoint
 *    disabled or deleted since is never sent to: the delivery is
 *    abandoned without a request. Otherwise it sends the body through
 *    `Receivers`, with the endpoint's secrets (the adapter signs with those
 *    that sign at the attempt's time, `signingAt`). An attempt made and
 *    not recorded (the run stopped in between) is made again: receivers
 *    deduplicate on the event's id.
 * 3. `record/<n>` records how it ended (`RecordAttempt`), which decides
 *    what follows: wait `retry/<n>` and make attempt n + 1, or stop.
 *
 * Nothing is undone: the delivery records every outcome.
 */
export class Deliver extends Domain.Saga(
  "Deliver",
  {
    key: RunId,
    input: { deliveryId: DeliveryId, run: Schema.Int, delayMillis: Schema.Int },
  },
  {
    description:
      "Makes the attempts of one run of a delivery: signed, retried on a schedule, recorded one by one.",
  },
) {}

export const DeliverLive = Deliver.toLayer(
  Effect.gen(function* () {
    const deliveries = yield* Delivery;
    const endpoints = yield* Endpoint;
    const events = yield* Event;
    const receivers = yield* Receivers;

    const attempt = (deliveryId: DeliveryId, run: number) =>
      Effect.gen(function* () {
        const over: Attempted = { _tag: "Over" };
        const delivery = yield* deliveries.get(deliveryId);
        if (delivery._tag !== "Open" || delivery.run !== run || delivery.status._tag !== "Pending")
          return over;
        const endpoint = yield* endpoints.get(delivery.endpointId);
        if (endpoint._tag !== "Registered" || endpoint.listing.status._tag !== "Enabled") {
          return {
            _tag: "Made",
            made: { _tag: "NotSent", reason: "endpointDisabled" },
          } as Attempted;
        }
        const event = yield* events.get(delivery.eventId);
        if (event._tag !== "Published") return over;
        const body = yield* bodyOf({
          eventId: delivery.eventId,
          workspaceId: event.workspaceId,
          occurredAt: event.occurredAt,
          payload: event.payload,
          sample: event.sample,
        });
        return yield* receivers
          .send({
            endpointId: delivery.endpointId,
            url: endpoint.listing.url,
            eventId: delivery.eventId,
            body,
            secret: endpoint.secret,
            headerSetId: endpoint.headers?.setId ?? null,
          })
          .pipe(
            Effect.map((sent): Attempted => ({ _tag: "Made", made: { _tag: "Sent", ...sent } })),
            Effect.catchTag("NotConfigured", () =>
              Effect.succeed<Attempted>({
                _tag: "Made",
                made: { _tag: "NotSent", reason: "notConfigured" },
              }),
            ),
          );
      });

    return Effect.fn(function* ({ deliveryId, run, delayMillis }) {
      if (delayMillis > 0) {
        yield* DurableClock.sleep({
          name: "start",
          duration: Duration.millis(delayMillis),
          inMemoryThreshold: Duration.zero,
        });
      }
      for (let number = 1; ; number++) {
        const attempted = yield* Activity.make({
          name: `attempt/${number}`,
          success: Attempted,
          execute: attempt(deliveryId, run),
        });
        if (attempted._tag === "Over") return;
        const next = yield* Activity.make({
          name: `record/${number}`,
          success: Next,
          execute: deliveries
            .send(RecordAttempt.make({ deliveryId, run, number, made: attempted.made }))
            .pipe(Effect.map(({ reply }) => reply.next)),
        });
        if (next._tag === "Stop") return;
        yield* DurableClock.sleep({
          name: `retry/${number}`,
          duration: Duration.millis(next.delayMillis),
          inMemoryThreshold: Duration.zero,
        });
      }
    });
  }),
);
