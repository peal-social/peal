import type { CustomerState } from "../Customer/CustomerState.ts";
import { type Standing, planOf } from "../Customer/Entitlements.ts";
import { limitsOf } from "../Limits/LimitsOf.ts";
import {
  type Meter,
  Meter as MeterSchema,
  groupOf,
  isBilled,
  isExternalPartnerMeter,
} from "../Meter.ts";
import { type RateCard, defaultSpendCap, termsOf, unitsWithin } from "../RateCard.ts";
import type { LimitReason } from "./LimitReached.rejection.ts";
import type { PeriodState } from "./PeriodState.ts";

/** Units of `meter` included this period: with a payment method, without one, or none once staff required one. */
export const includedOf = (
  card: RateCard,
  meter: Meter,
  standing: Standing,
  freeTier: boolean,
): number => {
  if (standing !== "free") return termsOf(card, meter).included;
  if (freeTier) return termsOf(card, meter).includedWithout;
  return 0;
};

/** The most units of a meter this period, and what set it. */
export interface Bound {
  readonly most: number;
  readonly by: "included" | "spendCap" | "threshold";
}

/**
 * The most units of `meter` the customer may use this period: what is
 * included, and for per-social-account pricing those past it that what bounds it
 * pays for: the group's spend cap (its other meters counted), and until a
 * first invoice is paid the threshold across every meter and the closed
 * periods not paid yet. Undefined for no end (messages and ads, once paid).
 * A meter whose price is not confirmed bills nothing past what is included.
 */
export const boundOf = (
  card: RateCard,
  meter: Meter,
  standing: Standing,
  customer: CustomerState,
  period: PeriodState,
): Bound | undefined => {
  if (!isBilled(meter)) {
    // Posts are bounded by the plan's posts a month alone, never by money.
    const most = limitsOf(
      card,
      planOf(customer),
      customer.freeTier,
      0,
      customer.limitOverride === true,
    ).scheduledPosts;
    return most === null ? undefined : { most, by: "included" };
  }
  // A staff limit override lifts Peal's own meters, never external-partner meters (X, Peal AI).
  if (customer.limitOverride === true && !isExternalPartnerMeter(meter)) return undefined;
  const included = includedOf(card, meter, standing, customer.freeTier);
  if (standing !== "payAsYouGo" || !card.meters[meter].confirmed)
    return { most: included, by: "included" };
  const others = MeterSchema.literals.filter((other) => other !== meter);
  const group = groupOf(meter);
  const byCap =
    group === undefined
      ? undefined
      : (customer.spendCaps[group] ?? defaultSpendCap(card, group)) -
        others
          .filter((other) => groupOf(other) === group)
          .reduce((sum, other) => sum + period.meters[other].charge, 0);
  const byThreshold = customer.paid
    ? undefined
    : card.threshold -
      customer.unpaid -
      others.reduce((sum, other) => sum + period.meters[other].charge, 0);
  let tightest: { readonly room: number; readonly by: "spendCap" | "threshold" } | undefined;
  if (byThreshold === undefined) {
    if (byCap !== undefined) tightest = { room: byCap, by: "spendCap" };
  } else if (byCap !== undefined && byCap <= byThreshold) {
    tightest = { room: byCap, by: "spendCap" };
  } else {
    tightest = { room: byThreshold, by: "threshold" };
  }
  return tightest === undefined
    ? undefined
    : {
        most: card.meters[meter].included + unitsWithin(card.meters[meter], tightest.room),
        by: tightest.by,
      };
};

/** Why a meter refuses past its bound: the threshold in words of its own, else the standing's. */
export const reasonOf = (bound: Bound, standing: Standing): LimitReason => {
  if (bound.by === "threshold") return "thresholdReached";
  if (standing === "free") return "paymentMethodRequired";
  if (standing === "legacy") return "planIncluded";
  if (standing === "pastDue") return "paymentFailed";
  return "spendCapReached";
};

/** Units past what is included with a payment method: what per-social-account pricing bills. */
export const billableOf = (card: RateCard, meter: Meter, used: number): number =>
  isBilled(meter) ? Math.max(0, used - card.meters[meter].included) : 0;
