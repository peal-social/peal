import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { statusAfter } from "../src/Delivery/Attempt.ts";
import { DeliveryCreated } from "../src/Delivery/CreateDelivery.command.ts";
import {
  AttemptRecorded,
  DeliveryAbandoned,
  RecordAttempt,
} from "../src/Delivery/RecordAttempt.command.ts";
import { EndpointDeleted } from "../src/Endpoint/DeleteEndpoint.command.ts";
import { EndpointListed } from "../src/Endpoint/EndpointListed.event.ts";
import { HeaderSetId } from "../src/Endpoint/Headers.ts";
import {
  DeliveriesFailing,
  EndpointDisabled,
  EndpointFailing,
  EndpointRecovered,
} from "../src/Endpoint/ReportAttempt.command.ts";
import { SecretRotated } from "../src/Endpoint/RotateSecret.command.ts";
import { EndpointUpdated } from "../src/Endpoint/UpdateEndpoint.command.ts";
import { bodyOf as writeBody, type Published } from "../src/Event/Body.ts";
import { EventPublished, PublishEvent } from "../src/Event/PublishEvent.command.ts";
import { NotConfigured, type Outcome, Receivers } from "../src/Receivers.external.ts";
import { headers1, told as warned } from "./fixtures.ts";
import {
  at,
  bluesky,
  delivery1,
  deliveryId1,
  endpoint1,
  ep1,
  event1,
  evt1,
  listing,
  postId,
  publish,
  published,
  registered,
  roster,
  secret1,
  secret2,
  story,
  t0,
  url1,
  ws,
} from "./fixtures.ts";

// The body an event is sent with.
const bodyOf = (event: Published): string => Effect.runSync(writeBody(event));

const publishedEvent = EventPublished.make({
  workspaceId: ws,
  occurredAt: at(t0),
  resourceId: postId,
  payload: published,
  sample: false,
  endpointIds: [ep1],
});

const created = DeliveryCreated.make({
  workspaceId: ws,
  endpointId: ep1,
  eventId: evt1,
  type: "post.published",
  resourceId: postId,
});

const body = bodyOf({
  eventId: evt1,
  workspaceId: ws,
  occurredAt: at(t0),
  payload: published,
  sample: false,
});

const answered = (status: number): Outcome => ({
  _tag: "Answered",
  status,
  excerpt: status >= 300 ? "Synthetic refusal" : null,
});

/** Attempt `number` of run 1, answered at `iso` with `outcome`, recorded on the delivery. */
const attempt = (number: number, iso: string, outcome: Outcome) =>
  [
    Story.call(Receivers.send, {
      endpointId: ep1,
      url: url1,
      eventId: evt1,
      body,
      secret: { current: secret1, previous: null },
      headerSetId: null,
    }),
    Story.succeed(Receivers.send, { at: at(iso), durationMs: 120, outcome }),
    Story.then(
      delivery1,
      AttemptRecorded.make({
        attempt: { run: 1, number, at: at(iso), durationMs: 120, outcome },
        status: statusAfter(number, at(iso), outcome),
      }),
    ),
  ] as const;

const told = [Story.then(event1, publishedEvent), Story.then(delivery1, created)] as const;

describe("publishing an event", () => {
  it.effect("an endpoint that listens is sent the event, signed, and the delivery succeeds", () =>
    story(
      ...registered(),
      Story.clock(t0),
      Story.when(publish()),
      ...told,
      ...attempt(1, t0, answered(204)),
    ),
  );

  it.effect("a workspace where nobody listens keeps nothing", () =>
    story(Story.clock(t0), Story.when(publish()), Story.state(event1, { _tag: "Absent" })),
  );

  it.effect("an endpoint that does not subscribe to the type hears nothing", () =>
    story(
      ...registered(listing({ eventTypes: ["post.failed"] })),
      Story.when(publish()),
      Story.state(event1, { _tag: "Absent" }),
    ),
  );

  it.effect("an endpoint that listens to other social accounts hears nothing", () =>
    story(
      ...registered(listing({ socialAccountIds: [bluesky] })),
      Story.when(publish()),
      Story.state(event1, { _tag: "Absent" }),
    ),
  );

  it.effect("an event told twice is published once", () =>
    story(
      ...registered(),
      Story.clock(t0),
      Story.when(publish()),
      ...told,
      ...attempt(1, t0, answered(200)),
      Story.when(publish()),
      Story.then(event1),
    ),
  );

  it.effect(
    "a partner fan-out event delivers customer workspaceId and workspaceExternalId to the partner home endpoint",
    () => {
      const customerWs = WorkspaceId.make("ws-customer-42");
      const partnerBody = bodyOf({
        eventId: evt1,
        workspaceId: customerWs,
        workspaceExternalId: "ext-customer-42",
        occurredAt: at(t0),
        payload: published,
        sample: false,
      });
      return story(
        ...registered(),
        Story.clock(t0),
        Story.when(
          PublishEvent.make({
            eventId: evt1,
            workspaceId: ws,
            sourceWorkspaceId: customerWs,
            workspaceExternalId: "ext-customer-42",
            occurredAt: at(t0),
            resourceId: postId,
            socialAccountIds: null,
            payload: published,
          }),
        ),
        Story.then(
          event1,
          EventPublished.make({
            workspaceId: ws,
            sourceWorkspaceId: customerWs,
            workspaceExternalId: "ext-customer-42",
            occurredAt: at(t0),
            resourceId: postId,
            payload: published,
            sample: false,
            endpointIds: [ep1],
          }),
        ),
        Story.then(delivery1, created),
        Story.call(Receivers.send, {
          endpointId: ep1,
          url: url1,
          eventId: evt1,
          body: partnerBody,
          secret: { current: secret1, previous: null },
          headerSetId: null,
        }),
        Story.succeed(Receivers.send, { at: at(t0), durationMs: 90, outcome: answered(204) }),
        Story.then(
          delivery1,
          AttemptRecorded.make({
            attempt: { run: 1, number: 1, at: at(t0), durationMs: 90, outcome: answered(204) },
            status: statusAfter(1, at(t0), answered(204)),
          }),
        ),
      );
    },
  );
});

describe("retrying a delivery", () => {
  it.effect(
    "a failed attempt is tried again after 5 seconds, and its endpoint counts the failure until one succeeds",
    () =>
      story(
        ...registered(),
        Story.clock(t0),
        Story.when(publish()),
        ...told,
        ...attempt(1, t0, answered(500)),
        Story.then(endpoint1, EndpointFailing.make({ since: at(t0) })),
        Story.advance("5 seconds"),
        ...attempt(2, "2026-11-30T09:00:05.000Z", answered(200)),
        Story.then(endpoint1, EndpointRecovered.make()),
      ),
  );

  it.effect("no answer is a failed attempt too", () =>
    story(
      ...registered(),
      Story.clock(t0),
      Story.when(publish()),
      ...told,
      ...attempt(1, t0, { _tag: "Unanswered", reason: "timeout" }),
      Story.then(endpoint1, EndpointFailing.make({ since: at(t0) })),
    ),
  );

  it.effect(
    "410 Gone fails the delivery and disables the endpoint at once, and the members are told once",
    () =>
      Effect.sync(() => void warned.splice(0)).pipe(
        Effect.andThen(
          story(
            ...registered(),
            Story.clock(t0),
            Story.when(publish()),
            ...told,
            ...attempt(1, t0, answered(410)),
            Story.then(
              endpoint1,
              EndpointDisabled.make({ workspaceId: ws, reason: "gone", at: at(t0) }),
            ),
            Story.then(
              roster,
              EndpointListed.make({
                endpointId: ep1,
                listing: listing({ status: { _tag: "Disabled", reason: "gone", at: at(t0) } }),
              }),
            ),
          ),
        ),
        Effect.andThen(
          Effect.sync(() => {
            assert.deepStrictEqual(
              warned.map((fact) => [fact._tag, fact.endpointId, fact.host]),
              // By its host, never the address, whose query holds a secret.
              [["Disabled", ep1, "receiver.example"]],
            );
            assert.ok(warned[0]?.eventId.startsWith(`Endpoint/${ep1}:`));
          }),
        ),
      ),
  );

  it.effect(
    "after eight attempts over about a day the delivery fails for good, and the workspace is told once",
    () => {
      const delays = [5, 300, 1800, 7200, 18000, 28800, 28800];
      let now = DateTime.toEpochMillis(at(t0));
      const steps = [];
      for (let number = 1; number <= 8; number++) {
        if (number > 1) {
          const delay = delays[number - 2] ?? 0;
          steps.push(Story.advance(Duration.seconds(delay)));
          now += delay * 1000;
        }
        const iso = new Date(now).toISOString();
        steps.push(...attempt(number, iso, answered(503)));
        if (number === 1)
          steps.push(Story.then(endpoint1, EndpointFailing.make({ since: at(t0) })));
      }
      steps.push(
        Story.then(
          endpoint1,
          DeliveriesFailing.make({ workspaceId: ws, day: "2026-12-01", deliveryId: deliveryId1 }),
        ),
      );
      return story(...registered(), Story.clock(t0), Story.when(publish()), ...told, ...steps);
    },
  );

  it.effect("an endpoint failing for five days is disabled, once, and told by its own event", () =>
    story(
      ...registered(),
      Story.given(endpoint1, EndpointFailing.make({ since: at("2026-11-25T09:00:00.000Z") })),
      Story.clock(t0),
      Story.when(publish()),
      ...told,
      ...attempt(1, t0, answered(500)),
      Story.then(
        endpoint1,
        EndpointDisabled.make({ workspaceId: ws, reason: "failing", at: at(t0) }),
      ),
      Story.then(
        roster,
        EndpointListed.make({
          endpointId: ep1,
          listing: listing({ status: { _tag: "Disabled", reason: "failing", at: at(t0) } }),
        }),
      ),
      Story.advance("5 seconds"),
      Story.then(
        delivery1,
        DeliveryAbandoned.make({
          run: 1,
          reason: "endpointDisabled",
          at: at("2026-11-30T09:00:05.000Z"),
        }),
      ),
      Story.then(endpoint1),
    ),
  );

  it.effect("a delivery is never sent to an endpoint disabled meanwhile", () =>
    story(
      ...registered(),
      Story.clock(t0),
      Story.when(publish()),
      ...told,
      ...attempt(1, t0, answered(500)),
      Story.then(endpoint1, EndpointFailing.make({ since: at(t0) })),
      Story.given(
        endpoint1,
        EndpointUpdated.make({
          listing: listing({ status: { _tag: "Disabled", reason: "manual", at: at(t0) } }),
          headers: null,
          failingSince: at(t0),
        }),
      ),
      Story.advance("5 seconds"),
      Story.then(
        delivery1,
        DeliveryAbandoned.make({
          run: 1,
          reason: "endpointDisabled",
          at: at("2026-11-30T09:00:05.000Z"),
        }),
      ),
    ),
  );

  it.effect("a delivery is never sent to an endpoint deleted meanwhile", () =>
    story(
      ...registered(),
      Story.clock(t0),
      Story.when(publish()),
      ...told,
      ...attempt(1, t0, answered(500)),
      Story.then(endpoint1, EndpointFailing.make({ since: at(t0) })),
      Story.given(endpoint1, EndpointDeleted.make({ workspaceId: ws })),
      Story.advance("5 seconds"),
      Story.then(
        delivery1,
        DeliveryAbandoned.make({
          run: 1,
          reason: "endpointDisabled",
          at: at("2026-11-30T09:00:05.000Z"),
        }),
      ),
    ),
  );

  it.effect(
    "a secret that no longer opens fails the delivery without a request, and the workspace is told",
    () =>
      story(
        ...registered(),
        Story.clock(t0),
        Story.when(publish()),
        ...told,
        Story.call(Receivers.send, { endpointId: ep1 }),
        Story.fail(Receivers.send, NotConfigured.make()),
        Story.then(
          delivery1,
          DeliveryAbandoned.make({ run: 1, reason: "notConfigured", at: at(t0) }),
        ),
        Story.then(
          endpoint1,
          DeliveriesFailing.make({ workspaceId: ws, day: "2026-11-30", deliveryId: deliveryId1 }),
        ),
      ),
  );

  it.effect(
    "a rotated secret is handed with the one before it, which the adapter signs with for a day",
    () => {
      const rotated = {
        current: secret2,
        previous: { secretId: secret1, until: at("2026-12-01T08:00:00.000Z") },
      };
      return story(
        ...registered(),
        Story.given(endpoint1, SecretRotated.make({ secret: rotated })),
        Story.clock(t0),
        Story.when(publish()),
        ...told,
        Story.call(Receivers.send, { secret: rotated }),
        Story.succeed(Receivers.send, { at: at(t0), durationMs: 80, outcome: answered(200) }),
        Story.then(
          delivery1,
          AttemptRecorded.make({
            attempt: { run: 1, number: 1, at: at(t0), durationMs: 80, outcome: answered(200) },
            status: { _tag: "Succeeded", at: at(t0) },
          }),
        ),
      );
    },
  );

  it.effect("an attempt recorded twice counts once", () => {
    const made = { _tag: "Sent" as const, at: at(t0), durationMs: 50, outcome: answered(500) };
    return story(
      Story.given(delivery1, created),
      Story.clock(t0),
      Story.when(RecordAttempt.make({ deliveryId: deliveryId1, run: 1, number: 1, made })),
      Story.then(
        delivery1,
        AttemptRecorded.make({
          attempt: { run: 1, number: 1, at: at(t0), durationMs: 50, outcome: answered(500) },
          status: statusAfter(1, at(t0), answered(500)),
        }),
      ),
      Story.replied({ next: { _tag: "Retry" as const, delayMillis: 5000 } }),
      Story.when(RecordAttempt.make({ deliveryId: deliveryId1, run: 1, number: 1, made })),
      Story.then(delivery1),
      Story.replied({ next: { _tag: "Retry" as const, delayMillis: 5000 } }),
    );
  });

  it.effect(
    "updating headers while a delivery is in flight refreshes the endpoint config instead of abandoning",
    () => {
      const headers2 = HeaderSetId.make("headers-2");
      return story(
        ...registered(listing({ headerNames: ["X-Token"] }), {
          setId: headers1,
          names: ["X-Token"],
          origin: "https://receiver.example",
        }),
        Story.clock(t0),
        Story.when(publish()),
        ...told,
        Story.call("stale", Receivers.send, { endpointId: ep1, headerSetId: headers1 }),
        Story.given(
          endpoint1,
          EndpointUpdated.make({
            listing: listing({ headerNames: ["X-Token"] }),
            headers: {
              setId: headers2,
              names: ["X-Token"],
              origin: "https://receiver.example",
            },
            failingSince: null,
          }),
        ),
        Story.fail("stale", Receivers.send, NotConfigured.make()),
        Story.call("fresh", Receivers.send, { endpointId: ep1, headerSetId: headers2 }),
        Story.succeed("fresh", Receivers.send, {
          at: at(t0),
          durationMs: 80,
          outcome: answered(200),
        }),
        Story.then(
          delivery1,
          AttemptRecorded.make({
            attempt: { run: 1, number: 1, at: at(t0), durationMs: 80, outcome: answered(200) },
            status: { _tag: "Succeeded", at: at(t0) },
          }),
        ),
        Story.then(endpoint1),
      );
    },
  );

  it.effect(
    "rotating the secret while a delivery is in flight refreshes the endpoint config instead of abandoning",
    () => {
      const rotated = {
        current: secret2,
        previous: { secretId: secret1, until: at("2026-12-01T09:00:00.000Z") },
      };
      return story(
        ...registered(),
        Story.clock(t0),
        Story.when(publish()),
        ...told,
        Story.call("stale", Receivers.send, {
          endpointId: ep1,
          secret: { current: secret1, previous: null },
        }),
        Story.given(endpoint1, SecretRotated.make({ secret: rotated })),
        Story.fail("stale", Receivers.send, NotConfigured.make()),
        Story.call("fresh", Receivers.send, { endpointId: ep1, secret: rotated }),
        Story.succeed("fresh", Receivers.send, {
          at: at(t0),
          durationMs: 80,
          outcome: answered(200),
        }),
        Story.then(
          delivery1,
          AttemptRecorded.make({
            attempt: { run: 1, number: 1, at: at(t0), durationMs: 80, outcome: answered(200) },
            status: { _tag: "Succeeded", at: at(t0) },
          }),
        ),
        Story.then(endpoint1),
      );
    },
  );

  it.effect(
    "an event expiring while a delivery is still pending settles the delivery and lets retention drop it",
    () =>
      story(
        ...registered(),
        Story.clock(t0),
        Story.when(publish()),
        ...told,
        Story.call(Receivers.send, { endpointId: ep1 }),
        Story.advance("30 days"),
        Story.state(event1, { _tag: "Absent" }),
        Story.state(delivery1, { _tag: "Open" }),
        Story.succeed(Receivers.send, {
          at: at("2026-12-30T09:00:00.000Z"),
          durationMs: 120,
          outcome: answered(500),
        }),
        Story.then(
          delivery1,
          AttemptRecorded.make({
            attempt: {
              run: 1,
              number: 1,
              at: at("2026-12-30T09:00:00.000Z"),
              durationMs: 120,
              outcome: answered(500),
            },
            status: statusAfter(1, at("2026-12-30T09:00:00.000Z"), answered(500)),
          }),
        ),
        Story.then(endpoint1, EndpointFailing.make({ since: at("2026-12-30T09:00:00.000Z") })),
        Story.advance("5 seconds"),
        Story.state(delivery1, { _tag: "Absent" }),
      ),
  );

  it.effect(
    "an endpoint deleted while a delivery is in flight abandons as endpointDisabled on NotConfigured without warning",
    () =>
      story(
        ...registered(listing({ headerNames: ["X-Token"] }), {
          setId: headers1,
          names: ["X-Token"],
          origin: "https://receiver.example",
        }),
        Story.clock(t0),
        Story.when(publish()),
        ...told,
        Story.call(Receivers.send, { endpointId: ep1, headerSetId: headers1 }),
        Story.given(endpoint1, EndpointDeleted.make({ workspaceId: ws })),
        Story.fail(Receivers.send, NotConfigured.make()),
        Story.then(
          delivery1,
          DeliveryAbandoned.make({ run: 1, reason: "endpointDisabled", at: at(t0) }),
        ),
        Story.then(endpoint1),
      ),
  );

  it.effect(
    "a delivery that finishes after ExpireDelivery fired while Pending is re-armed and dropped",
    () =>
      story(
        ...registered(),
        Story.clock(t0),
        Story.when(publish()),
        ...told,
        Story.call(Receivers.send, { endpointId: ep1 }),
        Story.advance("30 days"),
        Story.state(event1, { _tag: "Absent" }),
        Story.state(delivery1, { _tag: "Open" }),
        Story.succeed(Receivers.send, {
          at: at("2026-12-30T09:00:00.000Z"),
          durationMs: 80,
          outcome: answered(200),
        }),
        Story.state(delivery1, { _tag: "Absent" }),
      ),
  );
});
