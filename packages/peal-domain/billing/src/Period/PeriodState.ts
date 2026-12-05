import * as Schema from "effect/Schema";
import { Cents, type Meter, Units } from "../Meter.ts";

/** One meter in one period. */
export const MeterCount = Schema.Struct({
  /** Units used, across the customer's workspaces. */
  used: Units,
  /** Units past what is included reported to the payment provider so far. */
  billed: Units,
  /** What `billed` costs, in cents: never below zero. */
  charge: Cents.check(Schema.isGreaterThanOrEqualTo(0)),
  /** How many reports went out for it: each change of `billed` is one, and names the next. */
  reports: Units,
  /** Units of failed requests taken back for free. */
  forgiven: Units,
});
export type MeterCount = typeof MeterCount.Type;

const zero: MeterCount = { used: 0, billed: 0, charge: 0, reports: 0, forgiven: 0 };

/** A customer's book for one calendar month. */
export const PeriodState = Schema.Struct({
  opened: Schema.Boolean,
  closed: Schema.Boolean,
  meters: Schema.Struct({
    assistantRequests: MeterCount,
    assistantImages: MeterCount,
    outboundMessages: MeterCount,
    managedAds: MeterCount,
    automationRuns: MeterCount,
    xApi: MeterCount,
    posts: MeterCount,
  }),
});
export type PeriodState = typeof PeriodState.Type;

export const initialPeriod: PeriodState = {
  opened: false,
  closed: false,
  meters: {
    assistantRequests: zero,
    assistantImages: zero,
    outboundMessages: zero,
    managedAds: zero,
    automationRuns: zero,
    xApi: zero,
    posts: zero,
  },
};

/** The period with one meter's count replaced. */
export const withCount = (s: PeriodState, meter: Meter, count: MeterCount): PeriodState => ({
  ...s,
  meters: { ...s.meters, [meter]: count },
});

/** What the period bills past what is included, across its meters, in cents. */
export const chargeOf = (s: PeriodState): number =>
  s.meters.assistantRequests.charge +
  s.meters.assistantImages.charge +
  s.meters.outboundMessages.charge +
  s.meters.managedAds.charge +
  s.meters.automationRuns.charge +
  s.meters.xApi.charge;
