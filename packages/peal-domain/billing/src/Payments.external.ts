import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Meter } from "./Meter.ts";

/** The payment provider refused a usage report for good: the code is the report's own fault (its value, time or customer). */
export class UsageRefused extends Domain.Rejection("UsageRefused", { code: Schema.String }) {}

/**
 * The payment provider, as billing calls it. The server's adapter speaks
 * to Stripe: a usage report is a meter event under the report's identifier
 * and its time as the idempotency key, so a call made twice counts once;
 * account-days are a meter event of the social accounts' meter, the same
 * way; ending a subscription cancels it at once, without proration, under
 * the key given, and one already ended is done. An outage or an answer it
 * cannot read fails the call, and the policy that made it runs again.
 */
export class Payments extends Domain.ExternalSystem(
  "Payments",
  {
    reportUsage: {
      args: {
        identifier: Schema.NonEmptyString,
        providerCustomerId: Schema.NonEmptyString,
        meter: Meter,
        value: Schema.Int,
        at: Schema.DateTimeUtc,
      },
      success: Schema.Struct({}),
      error: UsageRefused,
    },
    reportAccountDays: {
      args: {
        identifier: Schema.NonEmptyString,
        providerCustomerId: Schema.NonEmptyString,
        value: Schema.Int,
        at: Schema.DateTimeUtc,
      },
      success: Schema.Struct({}),
      error: UsageRefused,
    },
    endSubscription: {
      args: { subscriptionId: Schema.NonEmptyString, idempotencyKey: Schema.NonEmptyString },
      success: Schema.Struct({}),
    },
  },
  {
    description:
      "The payment provider: usage reports for metered prices, and ending a subscription at once.",
  },
) {}
