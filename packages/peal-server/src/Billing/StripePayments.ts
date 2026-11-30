import { Retry } from "@distilled.cloud/stripe";
import { CreateBillingMeterEvent, DeleteSubscription } from "@distilled.cloud/stripe/stripe";
import { isBilled } from "peal-domain-billing/Meter";
import { Payments, UsageRefused } from "peal-domain-billing/Payments.external";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { meterEventRefusals, outcomeOf } from "./ProviderOutcome.ts";
import { ProviderUnavailable } from "./ProviderUnavailable.ts";
import { type StripeSettings, stripeClient } from "./StripeSettings.ts";

/**
 * Sends one meter event: `value` under the meter's event name for the
 * provider's customer, with the report's identifier and its time, and
 * `<identifier>:<seconds>` as the idempotency key, the same on every run,
 * so a call made twice counts once. A refusal for good is `UsageRefused`
 * with the provider's code; anything else may go again, and fails the run
 * (a defect), which runs again.
 */
const meterEvent =
  (client: ReturnType<typeof stripeClient>) =>
  (eventName: string, report: { readonly identifier: string; readonly providerCustomerId: string; readonly value: number; readonly at: DateTime.Utc }) => {
    const seconds = Math.floor(DateTime.toEpochMillis(report.at) / 1000);
    return CreateBillingMeterEvent({
      event_name: eventName,
      identifier: report.identifier,
      payload: { stripe_customer_id: report.providerCustomerId, value: String(report.value) },
      timestamp: seconds,
      idempotencyKey: `${report.identifier}:${seconds}`,
    }).pipe(
      Effect.as({}),
      Effect.catch((error) => {
        const outcome = outcomeOf(error, meterEventRefusals);
        return outcome.sort === "refused"
          ? Effect.fail(new UsageRefused({ code: outcome.code }))
          : Effect.die(new ProviderUnavailable({ operation: "meterEvent", outcome }));
      }),
      // One attempt per run, as before (`maxNetworkRetries: 0`): the policy is what runs again.
      Retry.none,
      Effect.provide(client),
      Effect.withSpan("Peal.Billing.meterEvent", { attributes: { "peal.billing.event_name": eventName } }),
    );
  };

/**
 * The payment provider through its SDK: usage and account-days as meter
 * events of the catalogue's meters, and ending a subscription at once,
 * without proration or an invoice. A subscription the provider says it
 * cannot end (gone, or ended already) is done: Stripe ends a subscription
 * once, and a DELETE takes no idempotency key.
 */
export const stripePayments = (settings: StripeSettings) => {
  const client = stripeClient(settings);
  const send = meterEvent(client);
  return Payments.toLayer(
    Effect.succeed({
      // `posts` is counted and never priced: the model reports none.
      reportUsage: ({ meter, ...report }) =>
        isBilled(meter) ? send(settings.lookupKeys[meter], report) : Effect.die(new Error(`The meter ${meter} is never reported`)),
      reportAccountDays: (report) => send(settings.lookupKeys.accounts, report),
      endSubscription: ({ subscriptionId, idempotencyKey }) =>
        DeleteSubscription({
          subscription_exposed_id: subscriptionId,
          invoice_now: false,
          prorate: false,
          cancellation_details: { comment: `Ended by Peal (${idempotencyKey})` },
        }).pipe(
          Effect.as({}),
          Effect.catch((error) => {
            const outcome = outcomeOf(error, new Set());
            if (outcome.sort === "unknown" && outcome.tag === "InvalidRequestError") {
              return Effect.logWarning("The payment provider had no subscription to end").pipe(
                Effect.annotateLogs({ subscriptionId, code: outcome.code ?? "none" }),
                Effect.as({}),
              );
            }
            return Effect.die(new ProviderUnavailable({ operation: "endSubscription", outcome }));
          }),
          Retry.none,
          Effect.provide(client),
          Effect.withSpan("Peal.Billing.endSubscription"),
        ),
    }),
  );
};
