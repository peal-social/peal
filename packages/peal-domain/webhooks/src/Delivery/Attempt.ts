import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { maxAttempts, retryDelays } from "../Limits.ts";
import { isGone, isSuccess, Outcome } from "../Receivers.external.ts";

/**
 * One attempt of a delivery: in which run (1, and one more per resend),
 * its number in the run, when, how long it took and how it ended.
 */
export const Attempt = Schema.Struct({
  run: Schema.Int,
  number: Schema.Int,
  at: Schema.DateTimeUtc,
  durationMs: Schema.Int,
  outcome: Outcome,
});
export type Attempt = typeof Attempt.Type;

/**
 * Why a delivery failed for good: every attempt of its run failed
 * (`exhausted`), the receiver answered 410 Gone (`gone`), its endpoint was
 * disabled or deleted before it got through (`endpointDisabled`), its
 * secret or a header value no longer opens (`notConfigured`), or its event
 * expired before it got through (`eventExpired`).
 */
export const FailureReason = Schema.Literals([
  "exhausted",
  "gone",
  "endpointDisabled",
  "notConfigured",
  "eventExpired",
]);
export type FailureReason = typeof FailureReason.Type;

/** Where a delivery stands: waiting for its next attempt, through, or failed for good. */
export const Status = Schema.Union([
  Schema.TaggedStruct("Pending", {
    nextAttemptAt: Schema.NullOr(Schema.DateTimeUtc),
    retryInMillis: Schema.Int,
  }),
  Schema.TaggedStruct("Succeeded", { at: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Failed", { at: Schema.DateTimeUtc, reason: FailureReason }),
]);
export type Status = typeof Status.Type;

/**
 * What a delivery is once attempt `number` of a run ended so: through on a
 * 2xx; failed for good on 410 Gone or when no attempt is left; otherwise
 * waiting `retryDelays[number - 1]` for the next.
 */
export const statusAfter = (number: number, at: DateTime.Utc, outcome: Outcome): Status => {
  if (isSuccess(outcome)) return { _tag: "Succeeded", at };
  if (isGone(outcome)) return { _tag: "Failed", at, reason: "gone" };
  const delay = number < maxAttempts ? retryDelays[number - 1] : undefined;
  return delay === undefined
    ? { _tag: "Failed", at, reason: "exhausted" }
    : {
        _tag: "Pending",
        nextAttemptAt: DateTime.addDuration(at, delay),
        retryInMillis: Duration.toMillis(delay),
      };
};
