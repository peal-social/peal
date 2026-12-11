import * as Schema from "effect/Schema";

/**
 * What a customer pays for by use, each with units included every period
 * across every workspace it pays for: the writing assistant's requests and
 * images on the server's provider, inbox messages sent (comment replies
 * included), managed ads active in the period, and calls to X's API at X's
 * rates. Persisted names: add, never rename.
 */
export const BilledMeter = Schema.Literals([
  "assistantRequests",
  "assistantImages",
  "outboundMessages",
  "managedAds",
  "automationRuns",
  "xApi",
]);
export type BilledMeter = typeof BilledMeter.Type;

/**
 * Every meter a workspace claims: the billed ones, and `posts`, the posts a
 * workspace's members give a time in a month, which is counted and bounded
 * by the plan's `scheduledPosts` but never priced or reported to the
 * payment provider. Persisted names: add, never rename.
 */
export const Meter = Schema.Literals([...BilledMeter.literals, "posts"]);
export type Meter = typeof Meter.Type;

/** Whether a meter is priced: every meter but `posts`. */
export const isBilled = (meter: Meter): meter is BilledMeter => meter !== "posts";

/**
 * Whether a meter covers a per-use cost Peal pays an external partner (X's API
 * or Peal's hosted writing assistant): never waived by a staff limit override.
 */
export const isExternalPartnerMeter = (meter: Meter): boolean =>
  meter === "xApi" || meter === "assistantRequests" || meter === "assistantImages";

/**
 * Whether a meter's included allowance scales per peak connected social account
 * (Peal's hosted writing assistant requests and images).
 */
export const isPerAccountMeter = (meter: Meter): boolean =>
  meter === "assistantRequests" || meter === "assistantImages";

/**
 * The meters whose spend past what is included a customer bounds with a
 * spend cap of its own: the writing assistant's two (one cap for both) and
 * X's. Messages and ads have none.
 */
export const SpendGroup = Schema.Literals(["assistant", "x"]);
export type SpendGroup = typeof SpendGroup.Type;

/** The meters of each group. */
export const metersOf: { readonly [G in SpendGroup]: ReadonlyArray<BilledMeter> } = {
  assistant: ["assistantImages", "assistantRequests"],
  x: ["xApi"],
};

/** The group whose spend cap bounds the meter; undefined for messages and ads. */
export const groupOf = (meter: Meter): SpendGroup | undefined =>
  meter === "assistantImages" || meter === "assistantRequests"
    ? "assistant"
    : meter === "xApi"
      ? "x"
      : undefined;

/** A count of units: a whole number, zero or more. */
export const Units = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** Units claimed at once: one or more. */
export const ClaimedUnits = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/** An amount of money in US dollar cents, excluding tax. */
export const Cents = Schema.Int;
