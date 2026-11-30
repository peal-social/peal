import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { DeliveryCreated } from "../src/Delivery/CreateDelivery.command.ts";
import { Delivery } from "../src/Delivery/Delivery.aggregate.ts";
import { deliveryIdOf } from "../src/Delivery/Delivery.id.ts";
import { AttemptRecorded } from "../src/Delivery/RecordAttempt.command.ts";
import { EndpointNotEnabled } from "../src/Endpoint/EndpointNotEnabled.rejection.ts";
import { EndpointNotFound } from "../src/Endpoint/EndpointNotFound.rejection.ts";
import { bodyOf } from "../src/Event/Body.ts";
import { Event } from "../src/Event/Event.aggregate.ts";
import { EventId } from "../src/Event/Event.id.ts";
import { EventPublished } from "../src/Event/PublishEvent.command.ts";
import { sampleOf } from "../src/Event/Samples.ts";
import { EventTaken, SendTest } from "../src/Event/SendTest.command.ts";
import { type Outcome, Receivers } from "../src/Receivers.external.ts";
import { as, at, ep1, ep2, evt1, listing, manager, reader, registered, story, t0, ws } from "./fixtures.ts";

const testId = EventId.make("test-1");
const testEvent = Event.ref(testId);
const testDelivery = Delivery.ref(deliveryIdOf(testId, ep1));
const ok: Outcome = { _tag: "Answered", status: 200, excerpt: null };

describe("testing an endpoint", () => {
  it.effect("webhook.test goes to the endpoint asked, whatever it subscribes to", () =>
    story(
      ...registered(listing({ eventTypes: ["media.ready"] })),
      Story.clock(t0),
      as(manager),
      Story.when(new SendTest({ endpointId: ep1, workspaceId: ws, eventId: testId })),
      Story.then(
        testEvent,
        new EventPublished({
          workspaceId: ws,
          occurredAt: at(t0),
          resourceId: ep1,
          payload: { type: "webhook.test", data: { endpointId: ep1 } },
          sample: false,
          endpointIds: [ep1],
        }),
      ),
      Story.then(
        testDelivery,
        new DeliveryCreated({ workspaceId: ws, endpointId: ep1, eventId: testId, type: "webhook.test", resourceId: ep1 }),
      ),
      Story.call(Receivers.send, {
        eventId: testId,
        body: '{"type":"webhook.test","data":{"workspaceId":"ws-1","endpointId":"ep-1"},"id":"test-1","timestamp":"2026-11-30T09:00:00.000Z","version":1,"workspaceExternalId":null}',
      }),
      Story.succeed(Receivers.send, { at: at(t0), durationMs: 10, outcome: ok }),
      Story.then(
        testDelivery,
        new AttemptRecorded({
          attempt: { run: 1, number: 1, at: at(t0), durationMs: 10, outcome: ok },
          status: { _tag: "Succeeded", at: at(t0) },
        }),
      ),
    ),
  );

  it.effect("a sample of a type is marked as one", () => {
    const payload = sampleOf("post.failed", at(t0));
    return story(
      ...registered(),
      Story.clock(t0),
      as(manager),
      Story.when(new SendTest({ endpointId: ep1, workspaceId: ws, eventId: testId, type: "post.failed" })),
      Story.then(
        testEvent,
        new EventPublished({ workspaceId: ws, occurredAt: at(t0), resourceId: ep1, payload, sample: true, endpointIds: [ep1] }),
      ),
      Story.then(
        testDelivery,
        new DeliveryCreated({ workspaceId: ws, endpointId: ep1, eventId: testId, type: "post.failed", resourceId: ep1 }),
      ),
      Story.call(Receivers.send, {
        body: bodyOf({ eventId: testId, workspaceId: ws, occurredAt: at(t0), payload, sample: true }),
      }),
      Story.succeed(Receivers.send, { at: at(t0), durationMs: 10, outcome: ok }),
      Story.then(
        testDelivery,
        new AttemptRecorded({
          attempt: { run: 1, number: 1, at: at(t0), durationMs: 10, outcome: ok },
          status: { _tag: "Succeeded", at: at(t0) },
        }),
      ),
    );
  });

  it.effect("a disabled endpoint is not tested", () =>
    story(
      ...registered(listing({ status: { _tag: "Disabled", reason: "manual", at: at(t0) } })),
      as(manager),
      Story.when(new SendTest({ endpointId: ep1, workspaceId: ws, eventId: testId })),
      Story.rejected(new EndpointNotEnabled({ endpointId: ep1 })),
    ),
  );

  it.effect("an event id already used is refused", () =>
    story(
      ...registered(),
      Story.given(
        Event.ref(evt1),
        new EventPublished({
          workspaceId: ws,
          occurredAt: at(t0),
          resourceId: ep1,
          payload: { type: "webhook.test", data: { endpointId: ep1 } },
          sample: false,
          endpointIds: [ep1],
        }),
      ),
      as(manager),
      Story.when(new SendTest({ endpointId: ep1, workspaceId: ws, eventId: evt1 })),
      Story.rejected(new EventTaken()),
    ),
  );

  it.effect("a missing endpoint", () =>
    story(
      as(manager),
      Story.when(new SendTest({ endpointId: ep2, workspaceId: ws, eventId: testId })),
      Story.rejected(new EndpointNotFound({ endpointId: ep2 })),
    ),
  );

  it.effect("a reader cannot test", () =>
    story(
      ...registered(),
      as(reader),
      Story.when(new SendTest({ endpointId: ep1, workspaceId: ws, eventId: testId })),
      Story.rejected(new MissingPermission({ permission: "webhooks:manage" })),
    ),
  );
});
