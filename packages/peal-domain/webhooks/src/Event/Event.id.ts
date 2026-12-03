import * as Schema from "effect/Schema";

/**
 * An event's id: the `id` of its payload and the `webhook-id` header, the
 * same on every attempt and every resend, so a receiver deduplicates on it.
 * The model that tells the event derives it from its own event
 * (`<stream>:<seq>`, as the envelope carries it), so telling twice is one
 * event. A test event's id is drawn by whoever sends `SendTest`.
 */
export const EventId = Schema.NonEmptyString.check(Schema.isMaxLength(256)).pipe(
  Schema.brand("EventId"),
);
export type EventId = typeof EventId.Type;
