import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { DeliveryCreated } from "../src/Delivery/CreateDelivery.command.ts";
import { Delivery } from "../src/Delivery/Delivery.aggregate.ts";
import { deliveryIdOf } from "../src/Delivery/Delivery.id.ts";
import { DeliveryNotFound } from "../src/Delivery/DeliveryNotFound.rejection.ts";
import { DeliveryResent } from "../src/Delivery/DeliveryResent.event.ts";
import { AttemptRecorded } from "../src/Delivery/RecordAttempt.command.ts";
import { ResendDeliveries } from "../src/Delivery/ResendDeliveries.command.ts";
import { DeliveryPending, ResendDelivery } from "../src/Delivery/ResendDelivery.command.ts";
import { EndpointNotEnabled } from "../src/Endpoint/EndpointNotEnabled.rejection.ts";
import { EndpointNotFound } from "../src/Endpoint/EndpointNotFound.rejection.ts";
import { EndpointUpdated } from "../src/Endpoint/UpdateEndpoint.command.ts";
import { bodyOf as writeBody, type Published } from "../src/Event/Body.ts";
import { Event } from "../src/Event/Event.aggregate.ts";
import { EventId } from "../src/Event/Event.id.ts";
import { EventPublished } from "../src/Event/PublishEvent.command.ts";
import { EventRetained } from "../src/Event/RetainEvent.command.ts";
import { type Outcome, Receivers } from "../src/Receivers.external.ts";
import {
  as,
  at,
  delivery1,
  deliveryId1,
  endpoint1,
  ep1,
  ep2,
  event1,
  evt1,
  listing,
  manager,
  postId,
  published,
  reader,
  registered,
  secret1,
  story,
  t0,
  url1,
  ws,
} from "./fixtures.ts";

// The body an event is sent with.
const bodyOf = (event: Published): string => Effect.runSync(writeBody(event));

const failed: Outcome = { _tag: "Answered", status: 500, excerpt: "Synthetic refusal" };
const ok: Outcome = { _tag: "Answered", status: 200, excerpt: null };

/** An event published to ep-1 and its delivery, failed for good. */
const failedDelivery = (eventId = evt1) => {
  const deliveryId = deliveryIdOf(eventId, ep1);
  return [
    Story.given(
      Event.ref(eventId),
      EventPublished.make({
        workspaceId: ws,
        occurredAt: at(t0),
        resourceId: postId,
        payload: published,
        sample: false,
        endpointIds: [ep1],
      }),
    ),
    Story.given(
      Delivery.ref(deliveryId),
      DeliveryCreated.make({
        workspaceId: ws,
        endpointId: ep1,
        eventId,
        type: "post.published",
        resourceId: postId,
      }),
      AttemptRecorded.make({
        attempt: { run: 1, number: 8, at: at(t0), durationMs: 30, outcome: failed },
        status: { _tag: "Failed", at: at(t0), reason: "exhausted" },
      }),
    ),
  ] as const;
};

const body = bodyOf({
  eventId: evt1,
  workspaceId: ws,
  occurredAt: at(t0),
  payload: published,
  sample: false,
});
const later = "2026-12-01T09:00:00.000Z";

describe("resending a delivery", () => {
  it.effect("a failed delivery starts a new run with the same event id and body", () =>
    story(
      ...registered(),
      ...failedDelivery(),
      Story.clock(later),
      as(manager),
      Story.when(
        ResendDelivery.make({ deliveryId: deliveryId1, endpointId: ep1, workspaceId: ws }),
      ),
      Story.then(
        delivery1,
        DeliveryResent.make({ deliveryId: deliveryId1, run: 2, delayMillis: 0 }),
      ),
      Story.then(event1, EventRetained.make({ until: at("2026-12-31T09:00:00.000Z") })),
      Story.call(Receivers.send, {
        url: url1,
        eventId: evt1,
        body,
        secret: { current: secret1, previous: null },
      }),
      Story.succeed(Receivers.send, { at: at(later), durationMs: 40, outcome: ok }),
      Story.then(
        delivery1,
        AttemptRecorded.make({
          attempt: { run: 2, number: 1, at: at(later), durationMs: 40, outcome: ok },
          status: { _tag: "Succeeded", at: at(later) },
        }),
      ),
    ),
  );

  it.effect("a delivery still on its way is not resent", () =>
    story(
      ...registered(),
      ...failedDelivery(),
      as(manager),
      Story.when(
        ResendDelivery.make({ deliveryId: deliveryId1, endpointId: ep1, workspaceId: ws }),
      ),
      Story.then(
        delivery1,
        DeliveryResent.make({ deliveryId: deliveryId1, run: 2, delayMillis: 0 }),
      ),
      Story.call(Receivers.send, { eventId: evt1 }),
      Story.when(
        ResendDelivery.make({ deliveryId: deliveryId1, endpointId: ep1, workspaceId: ws }),
      ),
      Story.rejected(DeliveryPending.make({ deliveryId: deliveryId1 })),
      Story.succeed(Receivers.send, { at: at(t0), durationMs: 40, outcome: ok }),
      Story.then(
        delivery1,
        AttemptRecorded.make({
          attempt: { run: 2, number: 1, at: at(t0), durationMs: 40, outcome: ok },
          status: { _tag: "Succeeded", at: at(t0) },
        }),
      ),
    ),
  );

  it.effect("a disabled endpoint is resent nothing", () =>
    story(
      ...registered(),
      ...failedDelivery(),
      Story.given(
        endpoint1,
        EndpointUpdated.make({
          listing: listing({ status: { _tag: "Disabled", reason: "manual", at: at(t0) } }),
          headers: null,
          failingSince: null,
        }),
      ),
      as(manager),
      Story.when(
        ResendDelivery.make({ deliveryId: deliveryId1, endpointId: ep1, workspaceId: ws }),
      ),
      Story.rejected(EndpointNotEnabled.make({ endpointId: ep1 })),
    ),
  );

  it.effect("a delivery of another endpoint is not found", () =>
    story(
      ...registered(),
      ...registered(listing({ endpointId: ep2 })),
      ...failedDelivery(),
      as(manager),
      Story.when(
        ResendDelivery.make({ deliveryId: deliveryId1, endpointId: ep2, workspaceId: ws }),
      ),
      Story.rejected(DeliveryNotFound.make({ deliveryId: deliveryId1 })),
    ),
  );

  it.effect("an endpoint of another workspace is not found", () =>
    story(
      ...registered(),
      ...failedDelivery(),
      as(manager, "ws-2"),
      Story.when(
        ResendDelivery.make({
          deliveryId: deliveryId1,
          endpointId: ep1,
          workspaceId: "ws-2" as typeof ws,
        }),
      ),
      Story.rejected(EndpointNotFound.make({ endpointId: ep1 })),
    ),
  );

  it.effect("a reader cannot resend", () =>
    story(
      ...registered(),
      ...failedDelivery(),
      as(reader),
      Story.when(
        ResendDelivery.make({ deliveryId: deliveryId1, endpointId: ep1, workspaceId: ws }),
      ),
      Story.rejected(MissingPermission.make({ permission: "webhooks:manage" })),
    ),
  );
});

describe("resending many deliveries", () => {
  const evt2 = EventId.make("Post/post-1:9");
  const deliveryId2 = deliveryIdOf(evt2, ep1);
  const missing = deliveryIdOf(EventId.make("Post/post-1:99"), ep1);

  it.effect("each failed delivery named starts a run, spaced out; the others are skipped", () =>
    story(
      ...registered(),
      ...failedDelivery(),
      ...failedDelivery(evt2),
      Story.clock(later),
      as(manager),
      Story.when(
        ResendDeliveries.make({
          endpointId: ep1,
          workspaceId: ws,
          deliveryIds: [deliveryId1, missing, deliveryId2],
        }),
      ),
      Story.then(
        delivery1,
        DeliveryResent.make({ deliveryId: deliveryId1, run: 2, delayMillis: 0 }),
      ),
      Story.then(
        Delivery.ref(deliveryId2),
        DeliveryResent.make({ deliveryId: deliveryId2, run: 2, delayMillis: 250 }),
      ),
      Story.replied({ resent: [deliveryId1, deliveryId2] }),
      Story.then(event1, EventRetained.make({ until: at("2026-12-31T09:00:00.000Z") })),
      Story.then(Event.ref(evt2), EventRetained.make({ until: at("2026-12-31T09:00:00.000Z") })),
      Story.call("first", Receivers.send, { eventId: evt1 }),
      Story.succeed("first", Receivers.send, { at: at(later), durationMs: 40, outcome: ok }),
      Story.then(
        delivery1,
        AttemptRecorded.make({
          attempt: { run: 2, number: 1, at: at(later), durationMs: 40, outcome: ok },
          status: { _tag: "Succeeded", at: at(later) },
        }),
      ),
      Story.advance("250 millis"),
      Story.call("second", Receivers.send, { eventId: evt2 }),
      Story.succeed("second", Receivers.send, { at: at(later), durationMs: 40, outcome: ok }),
      Story.then(
        Delivery.ref(deliveryId2),
        AttemptRecorded.make({
          attempt: { run: 2, number: 1, at: at(later), durationMs: 40, outcome: ok },
          status: { _tag: "Succeeded", at: at(later) },
        }),
      ),
    ),
  );

  it.effect("a disabled endpoint is resent nothing", () =>
    story(
      ...registered(),
      ...failedDelivery(),
      Story.given(
        endpoint1,
        EndpointUpdated.make({
          listing: listing({ status: { _tag: "Disabled", reason: "gone", at: at(t0) } }),
          headers: null,
          failingSince: null,
        }),
      ),
      as(manager),
      Story.when(
        ResendDeliveries.make({ endpointId: ep1, workspaceId: ws, deliveryIds: [deliveryId1] }),
      ),
      Story.rejected(EndpointNotEnabled.make({ endpointId: ep1 })),
    ),
  );
});
