import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "../Endpoint/Endpoint.id.ts";
import { EventType } from "../Event/Catalogue.ts";
import { EventId } from "../Event/Event.id.ts";
import { DeliveryId } from "./Delivery.id.ts";

/** An event is on its way to an endpoint: its first run starts. */
export class DeliveryCreated extends Domain.Event("DeliveryCreated", {
  workspaceId: WorkspaceId,
  endpointId: EndpointId,
  eventId: EventId,
  type: EventType,
  resourceId: Schema.String,
}) {}

/**
 * Create the delivery of a published event to one of the endpoints it was
 * published to. Sent by the `Fanout` policy; never refused, and a
 * delivery that exists records nothing more.
 */
export class CreateDelivery extends Domain.Command(
  "CreateDelivery",
  {
    input: {
      deliveryId: DeliveryId,
      workspaceId: WorkspaceId,
      endpointId: EndpointId,
      eventId: EventId,
      type: EventType,
      resourceId: Schema.String,
    },
    events: [DeliveryCreated],
  },
  { description: "Starts delivering a published event to one endpoint." },
) {}
