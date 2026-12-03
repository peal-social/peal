import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * The workspace's managed ads are paused this month: billing counts no
 * more of them (`reason` is billing's: a payment method required, or a
 * legacy plan's included ads used) until `resetsAt`. Nothing was reserved.
 */
export class LimitReached extends Domain.Rejection(
  "LimitReached",
  { reason: Schema.String, resetsAt: Schema.DateTimeUtc },
  {
    httpApiStatus: 402,
    description:
      "The workspace's managed ads are paused this month: `reason` says what would give more, `resetsAt` when the month resets.",
  },
) {}
