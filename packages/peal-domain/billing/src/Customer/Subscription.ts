import * as Schema from "effect/Schema";
import { PaidPlan } from "../Plan.ts";

/** Where a subscription stands, in the payment provider's words. Persisted names. */
export const SubscriptionStatus = Schema.Literals([
  "incomplete",
  "incomplete_expired",
  "trialing",
  "active",
  "past_due",
  "canceled",
  "unpaid",
  "paused",
]);
export type SubscriptionStatus = typeof SubscriptionStatus.Type;

/** A subscription as the latest event the customer accepted left it. */
export const Subscription = Schema.Struct({
  plan: PaidPlan,
  status: SubscriptionStatus,
  /** When the payment provider says the event happened, to the second. */
  at: Schema.DateTimeUtc,
  /** The customer's id at the payment provider. */
  providerCustomerId: Schema.NonEmptyString,
  /** When the contract started; null when the provider did not say. */
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type Subscription = typeof Subscription.Type;

/** Whether it gives its plan: paid for, in its trial, or past due while the provider retries. */
export const entitles = (status: SubscriptionStatus): boolean =>
  status === "active" || status === "trialing" || status === "past_due";

/** Whether the provider may still bill it: anything but cancelled or never completed. */
export const billsAt = (status: SubscriptionStatus): boolean =>
  status !== "canceled" && status !== "incomplete" && status !== "incomplete_expired";

/**
 * How far along its life a status is: incomplete until the first payment,
 * then live, then ended for good. A subscription never goes back a stage,
 * so of two events of the same second, the one further along is the later.
 */
export const stageOf = (status: SubscriptionStatus): number => {
  if (status === "incomplete") return 0;
  if (status === "canceled" || status === "incomplete_expired") return 2;
  return 1;
};
