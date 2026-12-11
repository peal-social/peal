import * as Schema from "effect/Schema";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { type Meter, Meter as MeterSchema, isBilled } from "../Meter.ts";
import { type RateCard, chargeOf, termsOf } from "../RateCard.ts";
import { billableOf } from "./Bound.ts";
import type { CalendarMonth } from "./Period.id.ts";
import type { MeterCount } from "./PeriodState.ts";

/**
 * A change of the units billed past what is included, to report to the
 * payment provider once: `value` more (or, given back, fewer) under
 * `identifier`, `<meter>:<customer>:<YYYY-MM>:<n>` for the period's n-th
 * report of the meter, so a rise after a fall never repeats one. A
 * persisted format.
 */
export const Report = Schema.Struct({
  identifier: Schema.NonEmptyString,
  providerCustomerId: Schema.NonEmptyString,
  meter: MeterSchema,
  value: Schema.Int,
});
export type Report = typeof Report.Type;

/** The fields every change of a meter's count carries: its count after, and the report it makes. */
export const Counted = {
  usedAfter: Schema.Int,
  billedAfter: Schema.Int,
  // Never below zero: what `chargeOf` gives for a price and a count that are not.
  chargeAfter: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  report: Schema.NullOr(Report),
};

/**
 * A meter's count once `usedAfter` units are used: while per-social-account
 * pricing bills the customer (`bills`, reported to it as `billedAs`), the
 * units past what is included are billed and the change reported;
 * otherwise what was billed stands and nothing is reported (after the
 * subscription ended, nothing is given back).
 */
export const countAfter = (
  card: RateCard,
  meter: Meter,
  count: MeterCount,
  usedAfter: number,
  bills: boolean,
  billedAs: string,
  customerId: WorkspaceId,
  month: CalendarMonth,
  payingIncluded: number,
): {
  readonly usedAfter: number;
  readonly billedAfter: number;
  readonly chargeAfter: number;
  readonly report: Report | null;
} => {
  const billedAfter = bills ? billableOf(meter, usedAfter, payingIncluded) : count.billed;
  const value = billedAfter - count.billed;
  return {
    usedAfter,
    billedAfter,
    chargeAfter: chargeOf(termsOf(card, meter), billedAfter),
    report:
      !bills || value === 0
        ? null
        : {
            identifier: `${meter}:${customerId}:${month}:${count.reports + 1}`,
            providerCustomerId: billedAs,
            meter,
            value,
          },
  };
};

/**
 * A meter's count once `units` are returned or forgiven (`usedAfter = count.used - units`).
 * When per-social-account pricing bills the customer, giving back `units` reduces
 * `count.billed` by at most `units` down to zero, matching `max(0, usedAfter - included)`
 * without recomputing nonlinear per-account allowances.
 */
export const countAfterReturn = (
  card: RateCard,
  meter: Meter,
  count: MeterCount,
  units: number,
  bills: boolean,
  billedAs: string,
  customerId: WorkspaceId,
  month: CalendarMonth,
): {
  readonly usedAfter: number;
  readonly billedAfter: number;
  readonly chargeAfter: number;
  readonly report: Report | null;
} => {
  const usedAfter = count.used - units;
  const billedAfter = bills && isBilled(meter) ? Math.max(0, count.billed - units) : count.billed;
  const value = billedAfter - count.billed;
  return {
    usedAfter,
    billedAfter,
    chargeAfter: chargeOf(termsOf(card, meter), billedAfter),
    report:
      !bills || value === 0
        ? null
        : {
            identifier: `${meter}:${customerId}:${month}:${count.reports + 1}`,
            providerCustomerId: billedAs,
            meter,
            value,
          },
  };
};

/** The count an event leaves. */
export const applied = (
  count: MeterCount,
  e: {
    readonly usedAfter: number;
    readonly billedAfter: number;
    readonly chargeAfter: number;
    readonly report: Report | null;
  },
): MeterCount => ({
  ...count,
  used: e.usedAfter,
  billed: e.billedAfter,
  charge: e.chargeAfter,
  reports: e.report === null ? count.reports : count.reports + 1,
});
