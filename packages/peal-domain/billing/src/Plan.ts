import * as Schema from "effect/Schema";

/**
 * The plans sold before per-social-account pricing, priced by connected social accounts
 * in tiers, from the smallest. No longer sold: kept for the subscriptions
 * that still hold one.
 */
export const LegacyPlan = Schema.Literals(["starter", "pro", "business", "agency"]);
export type LegacyPlan = typeof LegacyPlan.Type;

/**
 * What a subscription pays for: a legacy plan, or `payAsYouGo`, per-social-account
 * pricing on the rate card, the only plan sold. Persisted names.
 */
export const PaidPlan = Schema.Literals([...LegacyPlan.literals, "payAsYouGo"]);
export type PaidPlan = typeof PaidPlan.Type;

/** Every plan: `free` without a subscription, then the paid ones, from the smallest. */
export const Plan = Schema.Literals(["free", ...PaidPlan.literals]);
export type Plan = typeof Plan.Type;

/**
 * The larger of two paid plans: `payAsYouGo` above every legacy plan, as
 * moving to it ends the legacy one, so a customer holding both for a moment
 * is on per-social-account pricing.
 */
export const largerPlan = (left: PaidPlan, right: PaidPlan): PaidPlan =>
  PaidPlan.literals.indexOf(right) > PaidPlan.literals.indexOf(left) ? right : left;
