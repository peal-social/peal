import * as Domain from "@alchemy.run/domain";
import { EventId } from "./Event.id.ts";

/** The event is past its retention, and so is every delivery of it: it is removed next. */
export class EventExpired extends Domain.Event("EventExpired", {}) {}

/**
 * The deadline of an event, armed when it is published and again when one
 * of its deliveries is resent, `retention` after. Never refused.
 */
export class ExpireEvent extends Domain.Command(
  "ExpireEvent",
  { input: { eventId: EventId }, events: [EventExpired] },
  { description: "Marks an event as past its retention, so it is removed." },
) {}
