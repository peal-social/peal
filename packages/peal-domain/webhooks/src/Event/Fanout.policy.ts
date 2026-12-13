import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CreateDelivery } from "../Delivery/CreateDelivery.command.ts";
import { Delivery } from "../Delivery/Delivery.aggregate.ts";
import { deliveryIdOf } from "../Delivery/Delivery.id.ts";
import { Event } from "./Event.aggregate.ts";
import { EventPublished } from "./PublishEvent.command.ts";

/**
 * Whenever an event is published, create one delivery to each endpoint it
 * was published to. A delivery's id names the event and the endpoint, so
 * a policy that runs twice creates each once.
 */
export class Fanout extends Domain.Policy(
  "Fanout",
  { from: Event, on: [EventPublished] },
  { description: "Creates a delivery of each published event to each endpoint that wanted it." },
) {}

export const FanoutLive = Fanout.toLayer(
  Effect.gen(function* () {
    const deliveries = yield* Delivery;

    return Effect.fn(function* ({ source, event }) {
      for (const endpointId of event.endpointIds) {
        const deliveryId = deliveryIdOf(source.id, endpointId);
        yield* deliveries
          .send(
            CreateDelivery.make({
              deliveryId,
              workspaceId: event.workspaceId,
              endpointId,
              eventId: source.id,
              type: event.payload.type,
              resourceId: event.resourceId,
            }),
            { commandId: `create:${deliveryId}` },
          )
          .pipe(
            // The id was applied when the policy first ran: that delivery exists.
            Effect.catchTag("CommandIdReused", () => Effect.void),
          );
      }
    });
  }),
);
