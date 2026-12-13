import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DeliveryCreated } from "./CreateDelivery.command.ts";
import { Delivery } from "./Delivery.aggregate.ts";
import { DeliveryIndex } from "./DeliveryIndex.ts";
import { DeliveryResent } from "./DeliveryResent.event.ts";
import { AttemptRecorded, DeliveryAbandoned } from "./RecordAttempt.command.ts";

/** Every workspace's deliveries, one row each, in the log outside the model. */
export class DeliveryLog extends Domain.Projection(
  "DeliveryLog",
  {
    from: [Delivery],
    key: Delivery,
    on: [DeliveryCreated, AttemptRecorded, DeliveryAbandoned, DeliveryResent],
  },
  { description: "Every workspace's deliveries and their attempts, for the log a member reads." },
) {}

/**
 * Writes each delivery's row and applies each later event to it once (a
 * replay is keyed by the event's sequence), and deletes the rows of
 * deliveries a rewrite removes: `DropDelivery` reaches this projection.
 */
export const DeliveryLogLive = DeliveryLog.toLayer(
  Effect.gen(function* () {
    const index = yield* DeliveryIndex;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event, envelope } of batch) {
          switch (event._tag) {
            case "DeliveryCreated":
              yield* index.create(
                {
                  deliveryId: key.id,
                  workspaceId: event.workspaceId,
                  endpointId: event.endpointId,
                  eventId: event.eventId,
                  type: event.type,
                  resourceId: event.resourceId,
                  createdAt: envelope.at,
                  run: 1,
                  status: "pending",
                  reason: null,
                  nextAttemptAt: null,
                  attempts: [],
                },
                envelope.seq,
              );
              break;
            case "AttemptRecorded":
              yield* index.apply(key.id, envelope.seq, {
                _tag: "Attempted",
                attempt: event.attempt,
                status: event.status,
              });
              break;
            case "DeliveryAbandoned":
              yield* index.apply(key.id, envelope.seq, {
                _tag: "Abandoned",
                at: event.at,
                reason: event.reason,
              });
              break;
            case "DeliveryResent":
              yield* index.apply(key.id, envelope.seq, { _tag: "Resent", run: event.run });
              break;
          }
        }
      }),
      rewrite: Effect.fn(function* (batch) {
        yield* index.remove([
          ...new Set(batch.filter(({ after }) => after === undefined).map(({ key }) => key.id)),
        ]);
      }),
    };
  }),
  { batch: { size: 100, wait: "1 second" } },
);
