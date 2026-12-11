import {
  CreateBillingPortalSession,
  CreateCheckoutSession,
  CreateCustomer,
  CreateSubscription,
  GetPrices,
  GetSubscriptions,
  UpdateCustomer,
} from "@distilled.cloud/stripe/stripe";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import { freeAccountsOf, rateCard, type RateCard } from "peal-contract/rate-card";
import type { PortalFlow } from "peal-domain-billing/Customer/OpenPortal.command";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  billingAccountGroupIdentify,
  makeEvent,
  safeToken,
  workspaceEnvelope,
} from "../ProductAnalytics/Catalogue.ts";
import { parsePostHogSessionId, telemetryAttributesOf } from "../ProductAnalytics/Correlation.ts";
import { emitProductEvents } from "../ProductAnalytics/DomainEvents.ts";
import { customerKey } from "./ProviderEvent.ts";
import { type StripeSettings, stripeClient } from "./StripeSettings.ts";

/** The first of the month after `nowMs`, 00:00 UTC, in seconds: every subscription bills calendar months. */
export const firstOfNextMonth = (nowMs: number): number => {
  const now = DateTime.toDateUtc(DateTime.makeUnsafe(nowMs));
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) / 1000;
};

/**
 * When a checkout opened at `nowMs` closes: by the first of next month,
 * its billing anchor, and never sooner than the provider's shortest
 * session (30 minutes, a minute's margin) or later than its longest (a
 * day), counted from the hour, so the same order asked again within the
 * hour sends the same parameters under its idempotency key. The old
 * server's `payingParams`.
 */
export const expiresAt = (nowMs: number): number => {
  const now = Math.floor(nowMs / 1000);
  const hour = now - (now % 3600);
  return Math.max(now + 31 * 60, Math.min(hour + 24 * 60 * 60, firstOfNextMonth(nowMs)));
};

/** Why a checkout or a portal could not open, besides the model's own rejections. */
export type Unopened =
  | { readonly _tag: "CatalogueIncomplete" }
  | { readonly _tag: "ProviderUnavailable" };

/**
 * The prices of per-social-account pricing, by their lookup keys: the
 * social accounts' price, then each meter's, metered, so without a
 * quantity. None unless every one is found: no checkout opens without them.
 */
export const lineItems = (settings: StripeSettings) =>
  Effect.gen(function* () {
    const keys = Object.values(settings.lookupKeys);
    const listed = yield* GetPrices({ active: true, limit: 100, lookup_keys: keys });
    const byKey = new Map(
      listed.data.flatMap((price) =>
        price.lookup_key === null ? [] : [[price.lookup_key, price.id] as const],
      ),
    );
    const ids = keys.flatMap((key) => {
      const id = byKey.get(key);
      return id === undefined ? [] : [id];
    });
    return ids.length === keys.length
      ? Option.some(ids.map((price) => ({ price })))
      : Option.none();
  });

/** The customer's record at the provider: the one the model keeps, else one made now and kept, the first kept winning. */
const providerCustomerOf = (customerId: WorkspaceId, kept: string | null) =>
  Effect.gen(function* () {
    if (kept !== null) return kept;
    const made = yield* CreateCustomer({
      metadata: { [customerKey]: customerId },
      idempotencyKey: `customer-${customerId}`,
    });
    const billing = yield* BillingInternalApi.Client;
    const recorded = yield* billing.RecordProviderCustomer(
      { customerId, providerCustomerId: made.id },
      { commandId: `customer:${customerId}`, consistency: "strong" },
    );
    yield* emitProductEvents(
      [],
      [
        billingAccountGroupIdentify({
          billingAccountId: customerId,
          stripeCustomerId: recorded.reply.providerCustomerId,
          eventId: `stripe-customer:${recorded.reply.providerCustomerId}`,
        }),
      ],
    );
    return recorded.reply.providerCustomerId;
  });

const formatUsd = (cents: number): string =>
  cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;

/**
 * Plain-English summary shown above the confirm button on Stripe's setup
 * checkout page, derived from the rate card so it cannot drift from the site.
 */
export const checkoutSummary = (
  locale: "en" | "fr" | undefined,
  card: RateCard = rateCard,
): string => {
  const free = freeAccountsOf(card);
  const paidBands = card.prices.usd.accounts.bands
    .map((band, index) => ({
      band,
      from: (card.prices.usd.accounts.bands[index - 1]?.upTo ?? 0) + 1,
    }))
    .filter(({ band }) => band.monthly > 0);
  if (locale === "fr") {
    const ladder = paidBands
      .map(({ band, from }) =>
        band.upTo === null
          ? `${formatUsd(band.monthly)}/mois (${from}+)`
          : `${formatUsd(band.monthly)}/mois (${from}-${band.upTo})`,
      )
      .join(", ");
    return `$0 dus aujourd'hui. Les ${free} premiers comptes connectés sont gratuits, puis ${ladder} HT, facturés mensuellement à terme échu le 1er du mois. Tarifs complets : https://peal.social/fr/pricing`;
  }
  const ladder = paidBands
    .map(({ band, from }) =>
      band.upTo === null
        ? `${formatUsd(band.monthly)}/mo (${from}+)`
        : `${formatUsd(band.monthly)}/mo (${from}-${band.upTo})`,
    )
    .join(", ");
  return `$0 due today. First ${free} connected accounts are free, then ${ladder} excl. VAT, billed monthly in arrears on the 1st. Full pricing: https://peal.social/pricing`;
};

/**
 * Sets the customer's saved payment method as default and ensures an active
 * per-social-account metered subscription exists, anchored on the 1st of next
 * month without proration and with automatic tax enabled. Reused by both
 * hosted setup-mode Checkout completion and future in-app SetupIntent flows.
 */
export const activatePayAsYouGoSubscription = Effect.fn("Peal.Billing.activateSubscription")(
  function* (
    settings: StripeSettings,
    input: {
      readonly customerId: WorkspaceId;
      readonly providerCustomerId: string;
      readonly paymentMethodId: string;
      readonly orderId: string;
      readonly occurredAtMs: number;
    },
    prices: (settings: StripeSettings) => ReturnType<typeof lineItems> = lineItems,
  ) {
    yield* UpdateCustomer({
      customer: input.providerCustomerId,
      invoice_settings: { default_payment_method: input.paymentMethodId },
    });
    const existing = yield* GetSubscriptions({
      customer: input.providerCustomerId,
      status: "active",
      limit: 10,
    });
    const active = existing.data.find((sub) =>
      sub.items.data.some((item) => item.price.lookup_key === settings.lookupKeys.accounts),
    );
    if (active !== undefined) return active;
    const items = yield* prices(settings);
    if (Option.isNone(items)) return yield* Effect.fail<Unopened>({ _tag: "CatalogueIncomplete" });
    const metadata = { [customerKey]: input.customerId, orderId: input.orderId };
    return yield* CreateSubscription({
      customer: input.providerCustomerId,
      items: items.value,
      default_payment_method: input.paymentMethodId,
      automatic_tax: { enabled: true },
      billing_cycle_anchor: firstOfNextMonth(input.occurredAtMs),
      proration_behavior: "none",
      metadata,
      idempotencyKey: `subscription-${input.orderId}`,
    });
  },
);

/**
 * Opens the hosted setup checkout for per-social-account pricing: the member's
 * order first (`PlaceOrder`, judged by the model with the caller's own
 * session), then the customer's record at the provider, then a `mode: "setup"`
 * session under `checkout-<orderId>` so the customer sees a clean card-setup
 * screen with plain-English pricing copy instead of raw metered unit decimals.
 * On `checkout.session.completed`, the webhook attaches the saved payment
 * method and creates the metered subscription anchored on the 1st of next month.
 */
export const openCheckout = (
  settings: StripeSettings,
  request: {
    readonly headers: Headers.Headers;
    readonly customerId: WorkspaceId;
    readonly orderId: string;
    readonly consentVersion: string;
    readonly successUrl: string;
    readonly cancelUrl: string;
    readonly locale: "en" | "fr" | undefined;
    readonly nowMs: number;
  },
  prices: (settings: StripeSettings) => ReturnType<typeof lineItems> = lineItems,
) =>
  Effect.gen(function* () {
    const member = yield* BillingApi.Client;
    const { reply: order } = yield* member.PlaceOrder(
      {
        customerId: request.customerId,
        orderId: request.orderId,
        consentVersion: request.consentVersion,
      },
      { headers: request.headers, consistency: "strong" },
    );
    const customer = yield* providerCustomerOf(request.customerId, order.providerCustomerId);
    const items = yield* prices(settings);
    if (Option.isNone(items)) return yield* Effect.fail<Unopened>({ _tag: "CatalogueIncomplete" });
    const metadata = { [customerKey]: request.customerId, orderId: order.orderId };
    const session = yield* CreateCheckoutSession({
      mode: "setup",
      currency: "usd",
      customer,
      client_reference_id: request.customerId,
      metadata,
      setup_intent_data: { metadata },
      billing_address_collection: "required",
      customer_update: { address: "auto", name: "auto" },
      custom_text: { submit: { message: checkoutSummary(request.locale) } },
      expires_at: expiresAt(request.nowMs),
      success_url: request.successUrl,
      cancel_url: request.cancelUrl,
      ...(request.locale === undefined ? {} : { locale: request.locale }),
      idempotencyKey: `checkout-${order.orderId}`,
    });
    if (session.url === null) return yield* Effect.fail<Unopened>({ _tag: "ProviderUnavailable" });
    const sessionId = Option.getOrUndefined(parsePostHogSessionId(request.headers));
    yield* Effect.annotateCurrentSpan(
      telemetryAttributesOf({
        workspaceId: request.customerId,
        billingAccountId: request.customerId,
        stripeCustomerId: customer,
        sessionId,
      }),
    );
    yield* emitProductEvents([
      makeEvent(
        "billing_checkout_opened",
        workspaceEnvelope({
          workspaceId: request.customerId,
          billingAccountId: request.customerId,
          eventId: `checkout:${order.orderId}`,
          commandId: `checkout-${order.orderId}`,
          surface: "web",
          sessionId,
        }),
        {
          stripe_customer_id: safeToken(customer),
          order_id: safeToken(order.orderId),
          locale: request.locale ?? "en",
        },
      ),
    ]);
    return { url: session.url };
  }).pipe(
    Effect.provide(stripeClient(settings)),
    Effect.withSpan("Peal.Billing.openCheckout", { attributes: { "peal.critical": "true" } }),
  );

/**
 * Opens the provider's portal on the customer: its invoices, payment
 * method and subscription, or straight on changing the payment method.
 * The model judges the caller (`OpenPortal`) and names the record.
 */
export const openPortal = (
  settings: StripeSettings,
  request: {
    readonly headers: Headers.Headers;
    readonly customerId: WorkspaceId;
    readonly flow: PortalFlow;
    readonly returnUrl: string;
  },
) =>
  Effect.gen(function* () {
    const member = yield* BillingApi.Client;
    const {
      reply: { providerCustomerId },
    } = yield* member.OpenPortal(
      { customerId: request.customerId, flow: request.flow },
      { headers: request.headers, consistency: "strong" },
    );
    const session = yield* CreateBillingPortalSession({
      customer: providerCustomerId,
      return_url: request.returnUrl,
      ...Option.match(settings.portalConfiguration, {
        onNone: () => ({}),
        onSome: (configuration) => ({ configuration }),
      }),
      ...(request.flow === "paymentMethod"
        ? { flow_data: { type: "payment_method_update" as const } }
        : {}),
    });
    const sessionId = Option.getOrUndefined(parsePostHogSessionId(request.headers));
    yield* Effect.annotateCurrentSpan(
      telemetryAttributesOf({
        workspaceId: request.customerId,
        billingAccountId: request.customerId,
        stripeCustomerId: providerCustomerId,
        sessionId,
      }),
    );
    yield* emitProductEvents([
      makeEvent(
        "billing_portal_opened",
        workspaceEnvelope({
          workspaceId: request.customerId,
          billingAccountId: request.customerId,
          surface: "web",
          sessionId,
        }),
        {
          stripe_customer_id: safeToken(providerCustomerId),
          flow: safeToken(request.flow),
        },
      ),
    ]);
    return { url: session.url };
  }).pipe(
    Effect.provide(stripeClient(settings)),
    Effect.withSpan("Peal.Billing.openPortal", { attributes: { "peal.critical": "true" } }),
  );
