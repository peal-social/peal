import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { staff } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { DeliveryCreated } from "../src/Delivery/CreateDelivery.command.ts";
import { Deliveries } from "../src/Delivery/Deliveries.query.ts";
import { InvalidCursor } from "../src/Delivery/List.query.ts";
import { AttemptRecorded } from "../src/Delivery/RecordAttempt.command.ts";
import { EndpointUnlisted } from "../src/Endpoint/DeleteEndpoint.command.ts";
import { EndpointListed } from "../src/Endpoint/EndpointListed.event.ts";
import { Oversight } from "../src/Endpoint/Oversight.view.ts";
import { EndpointFailing } from "../src/Endpoint/ReportAttempt.command.ts";
import { EventPublished } from "../src/Event/PublishEvent.command.ts";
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
  mastodon,
  postId,
  publish,
  published,
  registered,
  roster,
  story,
  t0,
  url2,
  ws,
} from "./fixtures.ts";

const asStaff = Story.provide(CurrentActor, staff("staff-1"));
const refused: Outcome = {
  _tag: "Answered",
  status: 500,
  excerpt: "Synthetic answer with a customer's words",
};

// A story reads a view's state directly, not through its guard: that staff
// alone read `Oversight` is proven through the Api in the server's tests.
describe("what staff read", () => {
  it.effect("staff see each endpoint by host and status, never its address", () =>
    story(
      ...registered(listing({ socialAccountIds: [mastodon] })),
      Story.given(
        roster,
        EndpointListed.make({
          endpointId: ep2,
          listing: listing({
            endpointId: ep2,
            url: url2,
            status: { _tag: "Disabled", reason: "failing", at: at(t0) },
          }),
        }),
      ),
      asStaff,
      Story.view(Oversight, ws, {
        endpoints: {
          [ep1]: {
            endpointId: ep1,
            host: "receiver.example",
            status: { _tag: "Enabled" },
            eventTypes: 2,
            socialAccounts: 1,
            createdAt: at(t0),
            updatedAt: at(t0),
          },
          [ep2]: {
            endpointId: ep2,
            host: "other.example",
            status: { _tag: "Disabled", reason: "failing", at: at(t0) },
            eventTypes: 2,
            socialAccounts: 0,
            createdAt: at(t0),
            updatedAt: at(t0),
          },
        },
      }),
    ),
  );

  it.effect("an endpoint deleted leaves what staff see", () =>
    story(
      ...registered(),
      Story.given(roster, EndpointUnlisted.make({ endpointId: ep1 })),
      asStaff,
      Story.view(Oversight, ws, { endpoints: {} }),
    ),
  );

  it.effect("staff read a workspace's deliveries without what the receiver answered", () =>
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
      Story.succeed(Receivers.send, { at: at(t0), durationMs: 40, outcome: refused }),
      Story.then(
        delivery1,
        AttemptRecorded.make({
          attempt: { run: 1, number: 1, at: at(t0), durationMs: 40, outcome: refused },
          status: {
            _tag: "Pending",
            nextAttemptAt: at("2026-11-30T09:00:05.000Z"),
            retryInMillis: 5000,
          },
        }),
      ),
      Story.then(endpoint1, EndpointFailing.make({ since: at(t0) })),
      asStaff,
      Story.query(Deliveries, { workspaceId: ws }, [
        {
          deliveryId: deliveryId1,
          status: "pending",
          attempts: [
            {
              run: 1,
              number: 1,
              at: at(t0),
              durationMs: 40,
              outcome: { _tag: "Answered", status: 500, excerpt: null },
            },
          ],
        },
      ]),
      Story.query(Deliveries, { workspaceId: ws, status: "succeeded" }, []),
    ),
  );

  it.effect("a member does not read a workspace's deliveries as staff", () =>
    story(
      ...registered(),
      as(manager),
      Story.query(Deliveries, { workspaceId: ws }),
      Story.rejected(StaffOnly.make()),
    ),
  );

  it.effect("a cursor the log never gave is refused to staff too", () =>
    story(
      ...registered(),
      asStaff,
      Story.query(Deliveries, { workspaceId: ws }, undefined, { after: "not-a-cursor" }),
      Story.rejected(InvalidCursor.make()),
    ),
  );
});
