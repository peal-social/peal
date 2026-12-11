import { Retry } from "@distilled.cloud/stripe";
import { CreateBillingMeterEvent } from "@distilled.cloud/stripe/stripe";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";
import { isBilled } from "peal-domain-billing/Meter";
import { Payments, UsageRefused } from "peal-domain-billing/Payments.external";
import { billingMetering } from "../DomainMetrics.ts";
import { makeEvent, safeToken } from "../ProductAnalytics/Catalogue.ts";
import { emitProductEvents } from "../ProductAnalytics/DomainEvents.ts";
import { meterEventRefusals, outcomeOf } from "./ProviderOutcome.ts";
import { ProviderUnavailable } from "./ProviderUnavailable.ts";
import { type StripeSettings, stripeClient } from "./StripeSettings.ts";
import { endSubscriptionAtProvider } from "./SubscriptionEnd.ts";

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
  (
    eventName: string,
    report: {
      readonly identifier: string;
      readonly providerCustomerId: string;
      readonly value: number;
      readonly at: DateTime.Utc;
    },
  ) => {
    const seconds = Math.floor(DateTime.toEpochMillis(report.at) / 1000);
    const emitMeter = (outcome: "ok" | "refused" | "unavailable", code?: string) =>
      emitProductEvents([
        makeEvent(
          "billing_meter_reported",
          {
            distinctId: `stripe_customer:${report.providerCustomerId}`,
            eventId: `meter:${report.identifier}:${outcome}`,
            surface: "internal",
          },
          {
            meter: safeToken(eventName),
            stripe_customer_id: safeToken(report.providerCustomerId),
            value: report.value,
            outcome,
            ...(code === undefined ? {} : { reason: safeToken(code) }),
          },
        ),
      ]);
    return CreateBillingMeterEvent({
      event_name: eventName,
      identifier: report.identifier,
      payload: { stripe_customer_id: report.providerCustomerId, value: String(report.value) },
      timestamp: seconds,
      idempotencyKey: `${report.identifier}:${seconds}`,
    }).pipe(
      Effect.as({}),
      Effect.tap(() =>
        Effect.all(
          [
            Metric.update(Metric.withAttributes(billingMetering, { outcome: "ok" }), 1),
            emitMeter("ok"),
          ],
          { concurrency: 1, discard: true },
        ),
      ),
      Effect.catch((error) => {
        const outcome = outcomeOf(error, meterEventRefusals);
        return outcome.sort === "refused"
          ? Metric.update(Metric.withAttributes(billingMetering, { outcome: "refused" }), 1).pipe(
              Effect.andThen(emitMeter("refused", outcome.code)),
              Effect.andThen(Effect.fail(UsageRefused.make({ code: outcome.code }))),
            )
          : Metric.update(
              Metric.withAttributes(billingMetering, { outcome: "unavailable" }),
              1,
            ).pipe(
              Effect.andThen(emitMeter("unavailable")),
              Effect.andThen(
                Effect.die(new ProviderUnavailable({ operation: "meterEvent", outcome })),
              ),
            );
      }),
      // One attempt per run, as before (`maxNetworkRetries: 0`): the policy is what runs again.
      Retry.none,
      Effect.provide(client),
      Effect.withSpan("Peal.Billing.meterEvent", {
        attributes: {
          "peal.billing.event_name": eventName,
          "stripe.customer_id": report.providerCustomerId,
          "peal.critical": "true",
        },
      }),
    );
  };

/**
 * The payment provider through its SDK: usage and account-days as meter
 * events of the catalogue's meters, and ending a subscription at once,
 * without proration or an invoice. A subscription the provider no longer
 * has, or that reads ended already, is done (`SubscriptionEnd.ts`); any
 * other refusal fails the run, which runs again.
 */
export const stripePayments = (settings: StripeSettings) => {
  const client = stripeClient(settings);
  const send = meterEvent(client);
  return Payments.toLayer(
    Effect.succeed({
      // `posts` is counted and never priced: the model reports none.
      reportUsage: ({ meter, ...report }) =>
        isBilled(meter)
          ? send(settings.lookupKeys[meter], report)
          : Effect.die(new Error(`The meter ${meter} is never reported`)),
      reportAccountDays: (report) => send(settings.lookupKeys.accounts, report),
      endSubscription: ({ subscriptionId, idempotencyKey }) =>
        endSubscriptionAtProvider("endSubscription", {
          subscriptionId,
          invoiceNow: false,
          comment: `Ended by Peal (${idempotencyKey})`,
        }).pipe(
          Effect.annotateLogs({ subscriptionId }),
          Retry.none,
          Effect.provide(client),
          Effect.withSpan("Peal.Billing.endSubscription"),
        ),
    }),
  );
};
