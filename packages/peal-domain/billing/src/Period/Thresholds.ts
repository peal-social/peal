import type { CustomerState } from "../Customer/CustomerState.ts";
import type { Standing } from "../Customer/Entitlements.ts";
import {
  type Meter,
  type SpendGroup,
  groupOf,
  isBilled,
  isExternalPartnerMeter,
  metersOf,
} from "../Meter.ts";
import { type RateCard, defaultSpendCap } from "../RateCard.ts";
import { includedOf } from "./Bound.ts";
import type { PeriodState } from "./PeriodState.ts";

/** The shares of a spend cap that are told when crossed. */
export const capShares = [80, 100] as const;
export type CapShare = (typeof capShares)[number];

/**
 * Whether a claim took a customer without a payment method from below all
 * a meter includes to all of it: only meters that include something
 * without one (messages and ads), and never once staff took the free
 * tier away (nothing is included then).
 */
export const allowanceReached = (
  card: RateCard,
  meter: Meter,
  standing: Standing,
  customer: CustomerState,
  usedBefore: number,
  usedAfter: number,
): number | undefined => {
  if (
    !isBilled(meter) ||
    standing !== "free" ||
    card.meters[meter].includedWithout <= 0 ||
    (customer.limitOverride === true && !isExternalPartnerMeter(meter))
  )
    return undefined;
  const included = includedOf(card, meter, standing, customer.freeTier, 0);
  return included > 0 && usedBefore < included && usedAfter >= included ? included : undefined;
};

/** What a group's meters charge in a period, the meter claimed counted at `chargeAfter`. */
const groupCharge = (
  period: PeriodState,
  group: SpendGroup,
  meter: Meter,
  chargeAfter: number,
): number =>
  metersOf[group].reduce(
    (sum, other) => sum + (other === meter ? chargeAfter : period.meters[other].charge),
    0,
  );

/**
 * The shares of its group's spend cap a claim crossed, from what the group
 * charged before it to what it charges after: under per-social-account
 * pricing only. The rule is the old server's
 * (`before * 100 < share * cap <= after * 100`); its strict left side is what
 * keeps a cap of zero from ever being told, since no charge is below zero.
 */
export const capCrossings = (
  card: RateCard,
  meter: Meter,
  standing: Standing,
  customer: CustomerState,
  period: PeriodState,
  chargeAfter: number,
):
  | { readonly group: SpendGroup; readonly cap: number; readonly shares: ReadonlyArray<CapShare> }
  | undefined => {
  const group = groupOf(meter);
  if (group === undefined || standing !== "payAsYouGo") return undefined;
  const cap = customer.spendCaps[group] ?? defaultSpendCap(card, group);
  const before = groupCharge(period, group, meter, period.meters[meter].charge);
  const after = groupCharge(period, group, meter, chargeAfter);
  const shares = capShares.filter(
    (share) => before * 100 < share * cap && after * 100 >= share * cap,
  );
  return shares.length === 0 ? undefined : { group, cap, shares };
};
