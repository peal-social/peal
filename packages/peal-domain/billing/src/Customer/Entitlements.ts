import * as Schema from "effect/Schema";
import { type Meter, isExternalPartnerMeter, isPerAccountMeter } from "../Meter.ts";
import type { CalendarMonth } from "../Period/Period.id.ts";
import { type PaidPlan, type Plan, largerPlan } from "../Plan.ts";
import { type RateCard, effectiveIncluded, termsOf } from "../RateCard.ts";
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
    if (best === undefined || largerPlan(best[1].plan, entry[1].plan) !== best[1].plan)
      best = entry;
  }
  if (best === undefined)
    return { plan: "free", standing: "free", subscriptionId: undefined, billedAs: undefined };
  const [id, subscription] = best;
  const plan: PaidPlan = subscription.plan;
  if (plan !== "payAsYouGo")
    return { plan, standing: "legacy", subscriptionId: id, billedAs: undefined };
  return {
    plan,
    standing: subscription.status === "past_due" ? "pastDue" : "payAsYouGo",
    subscriptionId: id,
    billedAs: subscription.providerCustomerId,
  };
};

// The parts of an entitlement, one value each. `entitlementOf` reads a
// record of subscriptions the prover cannot see into, so a proof takes each
// of these as a pure function it does not look inside (each is tested in
// `test/Entitlements.test.ts`): the code that reads them is proved for
// every standing, plan and provider id they may give.

/** Where the customer stands for its meters. */
export const standingOf = (customer: CustomerState): Standing => entitlementOf(customer).standing;

/** The plan the customer's subscriptions give it. */
export const planOf = (customer: CustomerState): Plan => entitlementOf(customer).plan;

/** Whether per-social-account pricing bills the customer: its usage is reported. */
export const billsUsage = (customer: CustomerState): boolean =>
  entitlementOf(customer).billedAs !== undefined;

/**
 * Whether `meter` is billed to the payment provider for this customer: under a
 * staff limit override only external-partner meters (X, Peal's hosted assistant)
 * remain billable. Calls `entitlementOf` directly so the prover treats it as
 * one pure boolean (tested in `test/Entitlements.test.ts`).
 */
export const billsMeter = (customer: CustomerState, meter: Meter): boolean =>
  entitlementOf(customer).billedAs !== undefined &&
  (customer.limitOverride !== true || isExternalPartnerMeter(meter));

/** The customer's id at the payment provider, for one that `billsUsage`; empty otherwise. */
export const billedAsOf = (customer: CustomerState): string =>
  entitlementOf(customer).billedAs ?? "";

/**
 * The monotonic peak of connected social accounts for `customer` in `month`
 * (UTC), so disconnecting an account mid-month never shrinks per-account
 * monthly allowances retroactively. Pure integer expression so `@alchemy.run/domain/Prove`
 * keeps `Int` sort intact across `Claim`, `Return`, and `Forgiveness`.
 */
export const monthlyPeakOf = (customer: CustomerState, month: CalendarMonth): number => {
  const savedPeak =
    customer.monthPeak !== undefined && customer.monthPeak.month === month
      ? customer.monthPeak.peak
      : 0;
  return Math.max(customer.places.length, savedPeak);
};

/**
 * Units of `meter` included with a payment method for `customer` in `month`.
 * Only per-account AI meters inspect `customer.monthPeak` / `perAccountCap`,
 * keeping all other meters branch-free for `@alchemy.run/domain/Prove`.
 */
/**
 * Units of `meter` included with a payment method for `customer` in `month`.
 * Per-account AI meters scale with the month's monotonic peak connected
 * accounts (min 1, capped at `perAccountCap`).
 */
export const payingIncludedOf = (
  card: RateCard,
  customer: CustomerState,
  month: CalendarMonth,
  meter: Meter,
): number => {
  const terms = termsOf(card, meter);
  return isPerAccountMeter(meter)
    ? effectiveIncluded(terms, monthlyPeakOf(customer, month))
    : terms.included;
};

/**
 * Units of `meter` included for `customer` in `month` given its current
 * standing and free-tier flag. Calls `entitlementOf` directly so the prover
 * treats it as one pure value (tested in `test/Entitlements.test.ts`).
 */
export const includedFor = (
  card: RateCard,
  customer: CustomerState,
  month: CalendarMonth,
  meter: Meter,
): number => {
  const { standing } = entitlementOf(customer);
  if (standing !== "free") return payingIncludedOf(card, customer, month, meter);
  return customer.freeTier ? termsOf(card, meter).includedWithout : 0;
};

/**
 * Whether the customer was closed with its paying workspace: it had
 * workspaces, which only an opened customer takes, and reads as never
 * opened since. It grants no more usage to any workspace it still pays
 * for, which needs a payer of its own.
 */
export const isClosed = (customer: CustomerState): boolean =>
  !customer.opened && customer.workspaces.length > 0;
