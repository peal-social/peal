import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { EventId } from "./Event.id.ts";

/** The event's retention was extended to at least `until` so it outlives a resent delivery. */
export class EventRetained extends Domain.Event("EventRetained", {
  until: Schema.DateTimeUtc,
}) {}

/**
 * Advances an event's retention deadline monotonically to `until`.
 * Sent when a delivery of the event is created or resent; an earlier
 * `until` is a no-op so redeliveries and sibling deliveries never pull
 * the event's deadline backwards.
 */
export class RetainEvent extends Domain.Command(
  "RetainEvent",
  { input: { eventId: EventId, until: Schema.DateTimeUtc }, events: [EventRetained] },
  { description: "Advances an event's retention deadline to at least the given instant." },
) {}
