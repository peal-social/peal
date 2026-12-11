import * as Stripe from "@alchemy.run/stripe";
import * as Effect from "effect/Effect";
import {
  type Meter,
  type RateCard,
  catalogueLookupKeysOf,
  freeAccountsOf,
  rateCard,
  stripeTiersOf,
  stripeUnitAmountOf,
} from "peal-contract/rate-card";
import { type EnvironmentSettings, hostOf } from "./Settings.ts";

/**
 * The payment provider's catalogue of one environment, declared from the
 * rate card the site publishes (`peal-contract/rate-card`), so the prices
 * there and on the site cannot differ: one meter, one product and one
 * monthly metered price per line of the invoice (the social accounts'
 * account-days, then each meter), the account's tax settings, the
 * portal's configuration, the webhook the server reads and the event
 * destination of the meters' errors.
 *
 * The lookup keys and event names come from the same function the server
 * reads them with (`catalogueLookupKeysOf`), under the prefix `peal`, the
 * server's default (`STRIPE_LOOKUP_KEY_PREFIX`). Each environment has a
 * payment account of its own (the sandbox's is the provider's sandbox), so
 * both stages use the same names.
 *
 * Not applied: this file is not part of the stack's program yet. Wiring it
 * in gives the stack a payment provider's credential and creates these
 * resources at the provider, which is the owner's to decide.
 */

/** The lines of the invoice, from the social accounts to each meter, with the names and unit labels customers read. */
export const lines = [
  { line: "accounts", name: "Connected accounts", unitLabel: "account-day" },
  { line: "outboundMessages", name: "Inbox messages sent", unitLabel: "message" },
  { line: "managedAds", name: "Managed ads", unitLabel: "active ad" },
  { line: "automationRuns", name: "Automation runs", unitLabel: "run" },
  { line: "assistantRequests", name: "Writing assistant requests", unitLabel: "request" },
  { line: "assistantImages", name: "Writing assistant images", unitLabel: "image" },
  { line: "xApi", name: "X API usage at X's rates", unitLabel: "mill" },
] as const satisfies ReadonlyArray<{
  readonly line: "accounts" | Meter;
  readonly name: string;
  readonly unitLabel: string;
}>;

/** The tax code of every product: software as a service, for business use. */
export const taxCode = "txcd_10103001";

/** The prefix of the lookup keys and event names: the server's default. */
export const lookupKeyPrefix = "peal";

/**
 * The snapshot events the server's webhook reads (its `snapshotEvents`,
 * in `peal-server/src/Billing/StripeEvents.ts`: kept equal by hand, as a
 * stack does not import the server).
 */
export const webhookEvents = [
  "checkout.session.completed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "invoice.paid",
  "invoice.payment_failed",
  "charge.refunded",
  "refund.failed",
] as const;

/** The thin events of the meters' errors, read on their own destination. */
export const meterErrorEvents = [
  "v1.billing.meter.error_report_triggered",
  "v1.billing.meter.no_meter_found",
] as const;

const formatUsd = (cents: number): string =>
  cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;

const formatCount = (value: number): string => value.toLocaleString("en-US");

/** Customer-facing product description derived from the rate card so invoices and portal match the site. */
export const descriptionOf = (card: RateCard, line: "accounts" | Meter): string => {
  if (line === "accounts") {
    const free = freeAccountsOf(card);
    const freeDays = free * card.daysPerMonth;
    const paidBands = card.prices.usd.accounts.bands
      .map((band, index) => ({
        band,
        from: (card.prices.usd.accounts.bands[index - 1]?.upTo ?? 0) + 1,
      }))
      .filter(({ band }) => band.monthly > 0)
      .map(({ band, from }) =>
        band.upTo === null
          ? `${formatUsd(band.monthly)}/mo (${formatCount(from)}+)`
          : `${formatUsd(band.monthly)}/mo (${formatCount(from)}-${formatCount(band.upTo)})`,
      )
      .join(", ");
    return `First ${formatCount(free)} accounts free (${formatCount(freeDays)} account-days/mo), then ${paidBands}. Billed by account-day (${card.daysPerMonth}/mo).`;
  }
  const { allowance, perAccountCap } = card.meters[line];
  const { cents, per } = card.prices.usd.meters[line];
  switch (line) {
    case "outboundMessages":
      return `${formatCount(allowance)} messages/mo included, then ${formatUsd(cents)} per ${formatCount(per)} messages.`;
    case "managedAds":
      return `${formatCount(allowance)} active ads/mo included, then ${formatUsd(cents)} per active ad.`;
    case "automationRuns":
      return `${formatCount(allowance)} runs/mo included, then ${formatUsd(cents)} per ${formatCount(per)} runs.`;
    case "assistantRequests": {
      const cap =
        perAccountCap === undefined
          ? `${formatCount(allowance)}/mo`
          : `${formatCount(allowance)}/account (up to ${formatCount(allowance * perAccountCap)}/mo)`;
      return `${cap} included with a payment method, then ${formatUsd(cents)} per request with an optional spend cap (BYO keys are never metered).`;
    }
    case "assistantImages": {
      const cap =
        perAccountCap === undefined
          ? `${formatCount(allowance)}/mo`
          : `${formatCount(allowance)}/account (up to ${formatCount(allowance * perAccountCap)}/mo)`;
      return `${cap} included with a payment method, then ${formatUsd(cents)} per image with an optional spend cap (BYO keys are never metered).`;
    }
    case "xApi":
      return `X API calls passed through at X's published rates ($0.001 per unit), capped at ${formatUsd(card.x.defaultCeiling)}/mo by default.`;
  }
};

/** One line's price: the account ladder as graduated tiers on account-days, each meter at its unit price past what is included. */
const priceOf = (card: RateCard, line: "accounts" | Meter) =>
  line === "accounts"
    ? {
        tiersMode: "graduated" as const,
        tiers: stripeTiersOf(card).map(({ unitAmountDecimal, upTo }) => ({
          upTo: upTo ?? ("inf" as const),
          unitAmountDecimal,
        })),
      }
    : { unitAmountDecimal: stripeUnitAmountOf(line, card) };

const logicalOf = (line: string) => `${line.charAt(0).toUpperCase()}${line.slice(1)}`;

/** The catalogue of one environment, its webhook and its portal; what the server needs of them comes back. */
export const catalogue = (settings: EnvironmentSettings, card: RateCard = rateCard) =>
  Effect.gen(function* () {
    const keys = catalogueLookupKeysOf(lookupKeyPrefix);
    const app = `https://${hostOf(settings, settings.hostnames.app)}`;

    for (const { line, name, unitLabel } of lines) {
      const key = keys[line];
      const meter = yield* Stripe.BillingMeter(`Meter${logicalOf(line)}`, {
        displayName: name,
        eventName: key,
        defaultAggregation: { formula: "sum" },
        customerMapping: { type: "by_id", eventPayloadKey: "stripe_customer_id" },
        valueSettings: { eventPayloadKey: "value" },
      });
      const product = yield* Stripe.Product(`Product${logicalOf(line)}`, {
        name,
        description: descriptionOf(card, line),
        unitLabel,
        taxCode,
        metadata: { peal: key },
      });
      yield* Stripe.Price(`Price${logicalOf(line)}`, {
        product,
        currency: "usd",
        recurring: { interval: "month", usageType: "metered", meter: meter.id },
        taxBehavior: "exclusive",
        lookupKey: key,
        nickname: name,
        metadata: { peal: key },
        ...priceOf(card, line),
      });
    }

    // Prices exclude tax everywhere; Stripe Tax adds France's VAT at checkout.
    yield* Stripe.TaxSettings("Tax", {
      defaults: { taxBehavior: "exclusive", taxCode },
      headOffice: { address: { country: "FR" } },
    });

    // Cancelling and withdrawing stay Peal's own flows, with the words the
    // law asks for: the portal changes the card and the billing details, and
    // shows the invoices.
    const portal = yield* Stripe.BillingPortalConfiguration("Portal", {
      name: `Peal ${settings.environment}`,
      defaultReturnUrl: `${app}/settings/billing`,
      features: {
        invoiceHistory: { enabled: true },
        paymentMethodUpdate: { enabled: true },
        customerUpdate: { enabled: true, allowedUpdates: ["email", "address", "name", "tax_id"] },
        subscriptionCancel: { enabled: false },
      },
    });

    const webhook = yield* Stripe.WebhookEndpoint("Webhook", {
      url: `${app}/api/stripe/events`,
      enabledEvents: [...webhookEvents],
      description: `Peal ${settings.environment}: subscriptions, paid invoices and failed refunds`,
    });

    const meterErrors = yield* Stripe.EventDestination("MeterErrors", {
      eventPayload: "thin",
      enabledEvents: [...meterErrorEvents],
      webhookEndpoint: { url: `${app}/api/stripe/events/thin` },
      description: `Peal ${settings.environment}: errors in usage reports`,
    });

    return {
      portalConfiguration: portal.id,
      webhookSecret: webhook.secret,
      meterWebhookSecret: meterErrors.signingSecret,
    };
  });
