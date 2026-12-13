import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { retention } from "../Limits.ts";
import { Event } from "./Event.aggregate.ts";
import { ExpireEvent } from "./ExpireEvent.command.ts";
import { EventPublished } from "./PublishEvent.command.ts";
import { EventRetained } from "./RetainEvent.command.ts";

/**
 * Whenever an event is published or its retention is extended, arm its
 * expiry at the aggregate's current monotonic `retainUntil`. Because
 * this policy runs on the event stream itself and reads the latest
 * `retainUntil`, a redelivered earlier event never pulls `expire:<eventId>`
 * backwards in time.
 */
export class EventRetention extends Domain.Policy(
  "EventRetention",
  { from: Event, on: [EventPublished, EventRetained] },
  {
    description: "Schedules the end of an event at its monotonic retention deadline.",
  },
) {}

export const EventRetentionLive = EventRetention.toLayer(
  Effect.gen(function* () {
    const events = yield* Event;

    return Effect.fn(function* ({ source, envelope }) {
      const event = yield* events.get(source);
      if (event._tag !== "Published" || event.expired) return;
      const at = event.retainUntil ?? DateTime.addDuration(envelope.at, retention);
      yield* events.schedule(ExpireEvent.make({ eventId: source.id }), {
        at,
        commandId: `expire:${source.id}`,
      });
    });
  }),
);
