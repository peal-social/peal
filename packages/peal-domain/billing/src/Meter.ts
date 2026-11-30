import * as Schema from "effect/Schema";

/**
 * What a customer pays for by use, each with units included every period
 * across every workspace it pays for: the writing assistant's requests and
 * images on the server's provider, inbox messages sent (comment replies
 * included), managed ads active in the period, and calls to X's API at X's
 * rates. Persisted names: add, never rename.
 */
export const Meter = Schema.Literals([
  "assistantRequests",
  "assistantImages",
  "outboundMessages",
  "managedAds",
  "xApi",
]);
export type Meter = typeof Meter.Type;

/**
 * The meters whose spend past what is included a customer bounds with a
 * spend cap of its own: the writing assistant's two (one cap for both) and
 * X's. Messages and ads have none.
 */
export const SpendGroup = Schema.Literals(["assistant", "x"]);
export type SpendGroup = typeof SpendGroup.Type;

/** The meters of each group. */
export const metersOf: { readonly [G in SpendGroup]: ReadonlyArray<Meter> } = {
  assistant: ["assistantImages", "assistantRequests"],
  x: ["xApi"],
};

/** The group whose spend cap bounds the meter; undefined for messages and ads. */
export const groupOf = (meter: Meter): SpendGroup | undefined =>
  meter === "assistantImages" || meter === "assistantRequests" ? "assistant" : meter === "xApi" ? "x" : undefined;

/** A count of units: a whole number, zero or more. */
export const Units = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** Units claimed at once: one or more. */
export const ClaimedUnits = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/** An amount of money in US dollar cents, excluding tax. */
export const Cents = Schema.Int;
