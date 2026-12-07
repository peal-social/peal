import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { DeliveryCreated } from "../src/Delivery/CreateDelivery.command.ts";
import { Delivery } from "../src/Delivery/Delivery.aggregate.ts";
import { deliveryIdOf } from "../src/Delivery/Delivery.id.ts";
import { cursorOf } from "../src/Delivery/DeliveryIndex.ts";
import { DeliveryResent } from "../src/Delivery/DeliveryResent.event.ts";
import { InvalidCursor, List } from "../src/Delivery/List.query.ts";
import { AttemptRecorded } from "../src/Delivery/RecordAttempt.command.ts";
import { ResendDelivery } from "../src/Delivery/ResendDelivery.command.ts";
import { EndpointListed } from "../src/Endpoint/EndpointListed.event.ts";
import { Endpoints } from "../src/Endpoint/Endpoints.view.ts";
import { EraseWebhooks, WebhooksErased } from "../src/Endpoint/EraseWebhooks.command.ts";
import { EndpointDisabled, EndpointFailing } from "../src/Endpoint/ReportAttempt.command.ts";
import { Event } from "../src/Event/Event.aggregate.ts";
import { EventId } from "../src/Event/Event.id.ts";
import { EventPublished } from "../src/Event/PublishEvent.command.ts";
import { EventRetained, RetainEvent } from "../src/Event/RetainEvent.command.ts";
import { type Outcome, Receivers } from "../src/Receivers.external.ts";
import { Secrets } from "../src/Secrets.external.ts";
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
  mastodon,
  postId,
  publish,
  published,
  reader,
  registered,
  roster,
  story,
  t0,
  ws,
} from "./fixtures.ts";

const failed: Outcome = { _tag: "Answered", status: 500, excerpt: "Synthetic refusal" };
const gone: Outcome = { _tag: "Answered", status: 410, excerpt: null };
const ok: Outcome = { _tag: "Answered", status: 200, excerpt: null };

// A second event, delivered to the same endpoint an hour after the first.
const t1 = "2026-11-30T10:00:00.000Z";
const evt2 = EventId.make("Post/post-1:8");
const deliveryId2 = deliveryIdOf(evt2, ep1);
const delivery2 = Delivery.ref(deliveryId2);
// Where a page of the newer delivery ends.
const afterNewer = cursorOf({
  deliveryId: deliveryId2,
  workspaceId: ws,
  endpointId: ep1,
  eventId: evt2,
  type: "post.published",
  resourceId: postId,
  createdAt: at(t1),
  run: 1,
  status: "succeeded",
  reason: null,
  nextAttemptAt: null,
  attempts: [],
});

/** An event published and delivered at t0, as the stories before tell it. */
const delivered = [
  ...registered(),
  Story.clock(t0),
  Story.when(publish()),
  Story.then(
    event1,
    EventPublished.make({
      workspaceId: ws,
      occurredAt: at(t0),
      resourceId: postId,
      payload: published,
      sample: false,
      endpointIds: [ep1],
    }),
  ),
  Story.then(
    delivery1,
    DeliveryCreated.make({
      workspaceId: ws,
      endpointId: ep1,
      eventId: evt1,
      type: "post.published",
      resourceId: postId,
    }),
  ),
  Story.call(Receivers.send, { eventId: evt1 }),
  Story.succeed(Receivers.send, { at: at(t0), durationMs: 75, outcome: ok }),
  Story.then(
    delivery1,
    AttemptRecorded.make({
      attempt: { run: 1, number: 1, at: at(t0), durationMs: 75, outcome: ok },
      status: { _tag: "Succeeded", at: at(t0) },
    }),
  ),
] as const;

describe("the delivery log", () => {
  it.effect("a member reads each delivery with its attempts", () =>
    story(
      ...delivered,
      as(reader),
      Story.query(List, {}, [
        {
          deliveryId: deliveryId1,
          endpointId: ep1,
          eventId: evt1,
          type: "post.published",
          resourceId: postId,
          status: "succeeded",
          reason: null,
          run: 1,
          attempts: [{ run: 1, number: 1, at: at(t0), durationMs: 75, outcome: ok }],
        },
      ]),
      Story.query(List, { status: "failed" }, []),
      Story.query(List, { endpointId: ep1, type: "post.published", resourceId: postId }, [
        { deliveryId: deliveryId1 },
      ]),
    ),
  );

  it.effect("a failure is logged with its status and excerpt", () =>
    story(
      ...registered(),
      Story.clock(t0),
      Story.when(publish()),
      Story.then(
        event1,
        EventPublished.make({
          workspaceId: ws,
          occurredAt: at(t0),
          resourceId: postId,
          payload: published,
          sample: false,
          endpointIds: [ep1],
        }),
      ),
      Story.then(
        delivery1,
        DeliveryCreated.make({
          workspaceId: ws,
          endpointId: ep1,
          eventId: evt1,
          type: "post.published",
          resourceId: postId,
        }),
      ),
      Story.call(Receivers.send, { eventId: evt1 }),
      Story.succeed(Receivers.send, { at: at(t0), durationMs: 75, outcome: gone }),
      Story.then(
        delivery1,
        AttemptRecorded.make({
          attempt: { run: 1, number: 1, at: at(t0), durationMs: 75, outcome: gone },
          status: { _tag: "Failed", at: at(t0), reason: "gone" },
        }),
      ),
      Story.then(endpoint1, EndpointDisabled.make({ workspaceId: ws, reason: "gone", at: at(t0) })),
      Story.then(
        roster,
        EndpointListed.make({
          endpointId: ep1,
          listing: listing({ status: { _tag: "Disabled", reason: "gone", at: at(t0) } }),
        }),
      ),
      as(reader),
      Story.query(List, {}, [
        {
          status: "failed",
          reason: "gone",
          attempts: [{ run: 1, number: 1, at: at(t0), durationMs: 75, outcome: gone }],
        },
      ]),
    ),
  );

  it.effect("another workspace's member reads none of it", () =>
    story(...delivered, as(reader, "ws-2"), Story.query(List, {}, [])),
  );

  it.effect("the log is not read without webhooks:read", () =>
    story(
      ...delivered,
      as([]),
      Story.query(List, {}),
      Story.rejected(MissingPermission.make({ permission: "webhooks:read" })),
    ),
  );

  it.effect("a cursor this log never gave is refused", () =>
    story(
      ...delivered,
      as(reader),
      Story.query(List, {}, undefined, { after: "not-a-cursor" }),
      Story.rejected(InvalidCursor.make()),
    ),
  );

  it.effect("pages follow each other, newest first", () =>
    story(
      ...delivered,
      Story.clock(t1),
      Story.when(publish(published, [mastodon], evt2)),
      Story.then(
        Event.ref(evt2),
        EventPublished.make({
          workspaceId: ws,
          occurredAt: at(t0),
          resourceId: postId,
          payload: published,
          sample: false,
          endpointIds: [ep1],
        }),
      ),
      Story.then(
        delivery2,
        DeliveryCreated.make({
          workspaceId: ws,
          endpointId: ep1,
          eventId: evt2,
          type: "post.published",
          resourceId: postId,
        }),
      ),
      Story.call(Receivers.send, { eventId: evt2 }),
      Story.succeed(Receivers.send, { at: at(t1), durationMs: 75, outcome: ok }),
      Story.then(
        delivery2,
        AttemptRecorded.make({
          attempt: { run: 1, number: 1, at: at(t1), durationMs: 75, outcome: ok },
          status: { _tag: "Succeeded", at: at(t1) },
        }),
      ),
      as(reader),
      Story.query(
        List,
        {},
        (page) => {
          if (
            page.entries.map((row) => row.deliveryId).join() !== deliveryId2 ||
            page.cursor !== afterNewer
          )
            throw new Error("the first page holds the newer delivery, and the cursor after it");
        },
        { take: 1 },
      ),
      Story.query(List, {}, [{ deliveryId: deliveryId1 }], { take: 1, after: afterNewer }),
      as(manager),
      Story.clock("2026-12-01T09:00:00.000Z"),
      Story.when(
        ResendDelivery.make({ deliveryId: deliveryId1, endpointId: ep1, workspaceId: ws }),
      ),
      Story.then(
        delivery1,
        DeliveryResent.make({ deliveryId: deliveryId1, run: 2, delayMillis: 0 }),
      ),
      Story.then(event1, EventRetained.make({ until: at("2026-12-31T09:00:00.000Z") })),
      Story.call(Receivers.send, { eventId: evt1 }),
      Story.succeed(Receivers.send, {
        at: at("2026-12-01T09:00:00.000Z"),
        durationMs: 20,
        outcome: failed,
      }),
      Story.then(
        delivery1,
        AttemptRecorded.make({
          attempt: {
            run: 2,
            number: 1,
            at: at("2026-12-01T09:00:00.000Z"),
            durationMs: 20,
            outcome: failed,
          },
          status: {
            _tag: "Pending",
            nextAttemptAt: at("2026-12-01T09:00:05.000Z"),
            retryInMillis: 5000,
          },
        }),
      ),
      Story.then(endpoint1, EndpointFailing.make({ since: at("2026-12-01T09:00:00.000Z") })),
      Story.query(List, {}, [
        { deliveryId: deliveryId2 },
        { deliveryId: deliveryId1, run: 2, status: "pending" },
      ]),
    ),
  );
});

describe("retention", () => {
  it.effect(
    "a delivery and its event leave the log 30 days after the delivery's last run started",
    () =>
      story(
        ...delivered,
        Story.advance("30 days"),
        Story.state(delivery1, { _tag: "Absent" }),
        Story.state(event1, { _tag: "Absent" }),
        as(reader),
        Story.query(List, {}, []),
      ),
  );

  it.effect("nothing leaves before", () =>
    story(
      ...delivered,
      Story.advance("29 days"),
      Story.state(delivery1, { _tag: "Open" }),
      Story.state(event1, { _tag: "Published" }),
    ),
  );

  it.effect(
    "resending one delivery extends its event's retention past a sibling delivery's expiry, and earlier retention updates never move it backwards",
    () => {
      const delivery2 = Delivery.ref(deliveryIdOf(evt1, ep2));
      return story(
        ...registered(),
        ...registered(listing({ endpointId: ep2 })),
        Story.clock(t0),
        Story.when(publish()),
        Story.then(
          event1,
          EventPublished.make({
            workspaceId: ws,
            occurredAt: at(t0),
            resourceId: postId,
            payload: published,
            sample: false,
            endpointIds: [ep1, ep2],
          }),
        ),
        Story.then(
          delivery1,
          DeliveryCreated.make({
            workspaceId: ws,
            endpointId: ep1,
            eventId: evt1,
            type: "post.published",
            resourceId: postId,
          }),
        ),
        Story.then(
          delivery2,
          DeliveryCreated.make({
            workspaceId: ws,
            endpointId: ep2,
            eventId: evt1,
            type: "post.published",
            resourceId: postId,
          }),
        ),
        Story.call("ep1", Receivers.send, { endpointId: ep1, eventId: evt1 }),
        Story.call("ep2", Receivers.send, { endpointId: ep2, eventId: evt1 }),
        Story.succeed("ep1", Receivers.send, { at: at(t0), durationMs: 40, outcome: ok }),
        Story.succeed("ep2", Receivers.send, { at: at(t0), durationMs: 40, outcome: ok }),
        Story.then(
          delivery1,
          AttemptRecorded.make({
            attempt: { run: 1, number: 1, at: at(t0), durationMs: 40, outcome: ok },
            status: { _tag: "Succeeded", at: at(t0) },
          }),
        ),
        Story.then(
          delivery2,
          AttemptRecorded.make({
            attempt: { run: 1, number: 1, at: at(t0), durationMs: 40, outcome: ok },
            status: { _tag: "Succeeded", at: at(t0) },
          }),
        ),
        Story.advance("25 days"),
        as(manager),
        Story.when(
          ResendDelivery.make({ deliveryId: deliveryId1, endpointId: ep1, workspaceId: ws }),
        ),
        Story.then(
          delivery1,
          DeliveryResent.make({ deliveryId: deliveryId1, run: 2, delayMillis: 0 }),
        ),
        Story.then(event1, EventRetained.make({ until: at("2027-01-24T09:00:00.000Z") })),
        Story.call("resend", Receivers.send, { endpointId: ep1, eventId: evt1 }),
        Story.succeed("resend", Receivers.send, {
          at: at("2026-12-25T09:00:00.000Z"),
          durationMs: 40,
          outcome: ok,
        }),
        Story.then(
          delivery1,
          AttemptRecorded.make({
            attempt: {
              run: 2,
              number: 1,
              at: at("2026-12-25T09:00:00.000Z"),
              durationMs: 40,
              outcome: ok,
            },
            status: { _tag: "Succeeded", at: at("2026-12-25T09:00:00.000Z") },
          }),
        ),
        // An earlier RetainEvent (e.g. from a redelivered earlier run) is a no-op.
        Story.when(RetainEvent.make({ eventId: evt1, until: at("2026-12-30T09:00:00.000Z") })),
        Story.then(event1),
        // At day 30, sibling delivery2 expires, while delivery1 and event1 remain alive.
        Story.advance("5 days"),
        Story.state(delivery2, { _tag: "Absent" }),
        Story.state(delivery1, { _tag: "Open" }),
        Story.state(event1, { _tag: "Published" }),
        // 30 days after the resend (day 55), both delivery1 and event1 expire.
        Story.advance("25 days"),
        Story.state(delivery1, { _tag: "Absent" }),
        Story.state(event1, { _tag: "Absent" }),
      );
    },
  );
});

describe("erasing a workspace", () => {
  it.effect("its endpoints, their secrets, its deliveries and their events are removed", () =>
    story(
      ...delivered,
      Story.when(EraseWebhooks.make({ workspaceId: ws })),
      Story.then(roster, WebhooksErased.make({ endpointIds: [ep1] })),
      Story.call(Secrets.discard, { endpointId: ep1 }),
      Story.succeed(Secrets.discard, {}),
      Story.state(endpoint1, { _tag: "Absent" }),
      Story.state(delivery1, { _tag: "Absent" }),
      Story.state(event1, { _tag: "Absent" }),
      Story.state(roster, { endpoints: {} }),
      as(reader),
      Story.query(List, {}, []),
      Story.view(Endpoints, ws, Story.none),
      Story.when(publish(published, null, EventId.make("Post/post-1:8"))),
      Story.state(event1, { _tag: "Absent" }),
    ),
  );
});
