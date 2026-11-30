import * as Schema from "effect/Schema";
import { type PaidPlan, type Plan, largerPlan } from "../Plan.ts";
import type { CustomerState } from "./CustomerState.ts";
import { type Subscription, entitles } from "./Subscription.ts";

/**
 * Where a customer stands for its meters: no payment method (`free`),
 * per-social-account pricing (`payAsYouGo`, billed past what is included), the
 * same with a payment failing (`pastDue`: what is included with a payment
 * method, nothing past it while the provider retries), or a legacy plan,
 * which pays but prices no meter (`legacy`: what is included, nothing past).
 */
export const Standing = Schema.Literals(["free", "legacy", "pastDue", "payAsYouGo"]);
export type Standing = typeof Standing.Type;

/** What a customer's subscriptions give it. */
export interface Entitlement {
  readonly plan: Plan;
  readonly standing: Standing;
  /** The subscription that gives the plan, by its id; undefined on `free`. */
  readonly subscriptionId: string | undefined;
  /**
   * The customer's id at the payment provider while per-social-account pricing
   * bills it (`payAsYouGo` or `pastDue`): usage is reported to it.
   */
  readonly billedAs: string | undefined;
}

/**
 * The largest plan among the subscriptions that entitle (active, trialing,
 * past due), `payAsYouGo` above every legacy plan, else `free`.
 */
export const entitlementOf = (customer: CustomerState): Entitlement => {
  let best: readonly [string, Subscription] | undefined;
  for (const entry of Object.entries(customer.subscriptions)) {
    if (!entitles(entry[1].status)) continue;
    if (best === undefined || largerPlan(best[1].plan, entry[1].plan) !== best[1].plan) best = entry;
  }
  if (best === undefined) return { plan: "free", standing: "free", subscriptionId: undefined, billedAs: undefined };
  const [id, subscription] = best;
  const plan: PaidPlan = subscription.plan;
  if (plan !== "payAsYouGo") return { plan, standing: "legacy", subscriptionId: id, billedAs: undefined };
  return {
    plan,
    standing: subscription.status === "past_due" ? "pastDue" : "payAsYouGo",
    subscriptionId: id,
    billedAs: subscription.providerCustomerId,
  };
};
