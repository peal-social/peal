import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { BulkResending } from "./Delivery/BulkResending.decision.ts";
import { Deliver, DeliverLive } from "./Delivery/Deliver.saga.ts";
import { Deliveries, DeliveriesLive } from "./Delivery/Deliveries.query.ts";
import { Delivery } from "./Delivery/Delivery.aggregate.ts";
import { DeliveryLog, DeliveryLogLive } from "./Delivery/DeliveryLog.projection.ts";
import { DeliveryRemoval, DeliveryRemovalLive } from "./Delivery/DeliveryRemoval.policy.ts";
import { Dispatch, DispatchLive } from "./Delivery/Dispatch.policy.ts";
import { DropDelivery } from "./Delivery/DropDelivery.rewrite.ts";
import { Health, HealthLive } from "./Delivery/Health.policy.ts";
import { List, ListLive } from "./Delivery/List.query.ts";
import { Resending } from "./Delivery/Resending.decision.ts";
import { Retention, RetentionLive } from "./Delivery/Retention.policy.ts";
import { Change } from "./Endpoint/Change.decision.ts";
import { Disposal, DisposalLive } from "./Endpoint/Disposal.policy.ts";
import { DropEndpoint } from "./Endpoint/DropEndpoint.rewrite.ts";
import { DropRoster } from "./Endpoint/DropRoster.rewrite.ts";
import { Endpoint } from "./Endpoint/Endpoint.aggregate.ts";
import { Endpoints, EndpointsLive } from "./Endpoint/Endpoints.view.ts";
import { Erase, EraseLive } from "./Endpoint/Erase.saga.ts";
import { Erasure, ErasureLive } from "./Endpoint/Erasure.policy.ts";
import { Oversight, OversightLive } from "./Endpoint/Oversight.view.ts";
import { Registration } from "./Endpoint/Registration.decision.ts";
import { Removal } from "./Endpoint/Removal.decision.ts";
import { Reporting } from "./Endpoint/Reporting.decision.ts";
import { Roster } from "./Endpoint/Roster.aggregate.ts";
import { Standing, StandingLive } from "./Endpoint/Standing.view.ts";
import { Warning, WarningLive } from "./Endpoint/Warning.policy.ts";
import { DropEvent } from "./Event/DropEvent.rewrite.ts";
import { Event } from "./Event/Event.aggregate.ts";
import { EventRemoval, EventRemovalLive } from "./Event/EventRemoval.policy.ts";
import { EventRetention, EventRetentionLive } from "./Event/EventRetention.policy.ts";
import { Fanout, FanoutLive } from "./Event/Fanout.policy.ts";
import { Publication } from "./Event/Publication.decision.ts";
import { Trial } from "./Event/Trial.decision.ts";

/**
 * Peal's webhooks: the endpoints a workspace registers, the events told to
 * them, and each delivery of an event to an endpoint, signed, retried on a
 * schedule, logged for 30 days and resent by hand.
 */
export class Webhooks extends Domain.Model(
  "Webhooks",
  {
    aggregates: [Endpoint, Roster, Event, Delivery],
    decisions: [
      Registration,
      Change,
      Removal,
      Reporting,
      Publication,
      Trial,
      Resending,
      BulkResending,
    ],
    views: [Endpoints, Oversight, Standing],
    policies: [
      Fanout,
      Dispatch,
      Health,
      Retention,
      DeliveryRemoval,
      EventRetention,
      EventRemoval,
      Disposal,
      Erasure,
      Warning,
    ],
    projections: [DeliveryLog],
    queries: [List, Deliveries],
    sagas: [Deliver, Erase],
    rewrites: [DropDelivery, DropEvent, DropEndpoint, DropRoster],
  },
  {
    description:
      "A workspace's webhook endpoints, the events told to them, and the signed, retried and logged deliveries of each.",
  },
) {}

/**
 * The policies, the sagas, the projection, the queries and who may read the
 * endpoints. They require the `Receivers` and `Secrets` external systems
 * and the `DeliveryIndex`.
 */
export const WebhooksHandlers = Layer.mergeAll(
  WarningLive,
  EndpointsLive,
  StandingLive,
  OversightLive,
  FanoutLive,
  DispatchLive,
  HealthLive,
  RetentionLive,
  DeliveryRemovalLive,
  EventRetentionLive,
  EventRemovalLive,
  DisposalLive,
  ErasureLive,
  DeliverLive,
  EraseLive,
  DeliveryLogLive,
  ListLive,
  DeliveriesLive,
);
