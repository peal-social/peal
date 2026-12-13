import {
  CreateBillingPortalSession,
  CreateCheckoutSession,
  CreateCustomer,
  GetPrices,
} from "@distilled.cloud/stripe/stripe";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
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

/**
 * Opens the hosted checkout of per-social-account pricing: the member's
 * order first (`PlaceOrder`, judged by the model with the caller's own
 * session), then the customer's record at the provider, then a session
 * under `checkout-<orderId>`: a card always, Stripe Tax with the address
 * and VAT number kept on the customer, calendar months anchored on the
 * first of next month without proration, and the customer named in the
 * subscription's metadata so its events find it. The old server's flow.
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
      mode: "subscription",
      customer,
      client_reference_id: request.customerId,
      line_items: items.value,
      metadata,
      subscription_data: {
        metadata,
        billing_cycle_anchor: firstOfNextMonth(request.nowMs),
        proration_behavior: "none",
      },
      payment_method_collection: "always",
      automatic_tax: { enabled: true },
      billing_address_collection: "required",
      customer_update: { address: "auto", name: "auto" },
      tax_id_collection: { enabled: true },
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
