import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Outcome } from "../Receivers.external.ts";
import { Attempt, Status } from "./Attempt.ts";
import { DeliveryId } from "./Delivery.id.ts";

/** An attempt was made and how it ended, with where the delivery now stands. */
export class AttemptRecorded extends Domain.Event("AttemptRecorded", {
  attempt: Attempt,
  status: Status,
}) {}

/** Why a delivery was abandoned without sending a request. */
export const AbandonReason = Schema.Literals(["endpointDisabled", "notConfigured", "eventExpired"]);
export type AbandonReason = typeof AbandonReason.Type;

/**
 * The delivery failed for good without a request: its endpoint is
 * disabled or deleted (`endpointDisabled`), its secret or a header
 * value no longer opens (`notConfigured`), or its event has already
 * expired (`eventExpired`).
 */
export class DeliveryAbandoned extends Domain.Event("DeliveryAbandoned", {
  run: Schema.Int,
  reason: AbandonReason,
  at: Schema.DateTimeUtc,
}) {}

/** What the `Deliver` saga found at one attempt: a request made and how it ended, or none sent. */
export const Made = Schema.Union([
  Schema.TaggedStruct("Sent", { at: Schema.DateTimeUtc, durationMs: Schema.Int, outcome: Outcome }),
  Schema.TaggedStruct("NotSent", {
    reason: AbandonReason,
  }),
]);
export type Made = typeof Made.Type;

/** What the saga does next: wait and try again, or stop. */
export const Next = Schema.Union([
  Schema.TaggedStruct("Retry", { delayMillis: Schema.Int }),
  Schema.TaggedStruct("Stop", {}),
]);

/**
 * Record attempt `number` of run `run`. Sent by the `Deliver` saga after
 * each attempt; it reports a fact, so it is never refused. The number is
 * the saga's, so an attempt recorded twice counts once, and one for a run
 * that is over, or no longer the delivery's last, records nothing.
 */
export class RecordAttempt extends Domain.Command(
  "RecordAttempt",
  {
    input: { deliveryId: DeliveryId, run: Schema.Int, number: Schema.Int, made: Made },
    events: [AttemptRecorded, DeliveryAbandoned],
    reply: { next: Next },
  },
  { description: "Records how one attempt of a delivery ended, and whether another follows." },
) {}
