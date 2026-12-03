import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Meter, Units } from "../Meter.ts";

/**
 * Why a meter refused: no payment method and what is included without one
 * is used (`paymentMethodRequired`); per-social-account pricing would pass the
 * group's spend cap (`spendCapReached`), or what it may bill in all until a
 * first invoice is paid (`thresholdReached`); a legacy plan includes no
 * more (`planIncluded`); a payment is failing (`paymentFailed`). Persisted
 * names.
 */
export const LimitReason = Schema.Literals([
  "paymentMethodRequired",
  "spendCapReached",
  "thresholdReached",
  "planIncluded",
  "paymentFailed",
]);
export type LimitReason = typeof LimitReason.Type;

/**
 * The customer used what a meter allows it this period: `allowed` units, of
 * which `used`, until `resetsAt`. Nothing was counted.
 */
export class LimitReached extends Domain.Rejection(
  "LimitReached",
  { meter: Meter, allowed: Units, used: Units, reason: LimitReason, resetsAt: Schema.DateTimeUtc },
  {
    httpApiStatus: 402,
    description:
      "The customer used what this meter allows it this period. `reason` says what would give more.",
  },
) {}
