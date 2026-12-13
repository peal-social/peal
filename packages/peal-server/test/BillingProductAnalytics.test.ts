import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import * as Tracer from "effect/Tracer";
import { InternalApi } from "peal-domain-billing/InternalApi.api";
import { Payments } from "peal-domain-billing/Payments.external";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemoryPayments } from "../src/Billing/MemoryPayments.ts";
import { customerKey } from "../src/Billing/ProviderEvent.ts";
import { receiveEvent } from "../src/Billing/StripeEvents.ts";
import { stripePayments } from "../src/Billing/StripePayments.ts";
import { PostHogProductAnalytics } from "../src/ProductAnalytics/PostHogProductAnalytics.ts";
import {
  forbiddenHogQlIdentifiers,
  reconcileBillingRevenue,
  stripeHogQlViews,
} from "../src/ProductAnalytics/StripeReconciliation.ts";
import { fakeProvider } from "./Billing/fakeProvider.ts";
import {
  billingWorld,
  settingsAt as stripeSettingsAt,
  signed,
  webhookSecret,
} from "./Billing/support.ts";
import { type Answer, fakeHttp, type Received } from "./fakeHttp.ts";

const ws = WorkspaceId.make("ws-billing-analytics-synthetic");
const unreachable = "http://127.0.0.1:9";

const fakePostHog = (request: Received): Answer => {
  if (request.path === "/i/v1/analytics/events") {
    const batch = (request.body as { batch: ReadonlyArray<{ uuid: string }> }).batch;
    return {
      status: 200,
      body: { results: Object.fromEntries(batch.map(({ uuid }) => [uuid, { result: "ok" }])) },
    };
  }
  return { status: 404, body: { detail: "not found" } };
};

interface CapturedPostHogEvent {
  readonly event: string;
  readonly distinct_id: string;
  readonly uuid?: string;
  readonly properties: Schema.JsonObject;
}

const capturedEvents = (received: ReadonlyArray<Received>) =>
  received
    .filter((request) => request.path === "/i/v1/analytics/events")
    .flatMap((request) => (request.body as { batch: ReadonlyArray<CapturedPostHogEvent> }).batch);

const posthogLayer = (url: string) =>
  PostHogProductAnalytics({
    key: Redacted.make("phc_synthetic_billing"),
    host: url,
    environment: "test",
    excluded: new Set(),
    erasure: Option.none(),
  }).pipe(Layer.provide(FetchHttpClient.layer));

const collectingTracer = () => {
  const spans: Array<Tracer.Span> = [];
  const base = Tracer.make({
    span(options) {
      const span = Tracer.nativeTracer.span(options);
      spans.push(span);
      return span;
    },
  });
  return { spans, layer: Layer.succeed(Tracer.Tracer, base) };
};

const deliver = (payload: string) =>
  receiveEvent(stripeSettingsAt(unreachable), payload, signed(payload, webhookSecret));

const subscriptionCreated = JSON.stringify({
  id: "evt_synthetic_sub_created",
  object: "event",
  type: "customer.subscription.created",
  created: 1_795_000_000,
  data: {
    object: {
      id: "sub_synthetic_corr",
      object: "subscription",
      customer: "cus_synthetic_corr",
      status: "active",
      start_date: 1_794_999_900,
      metadata: { [customerKey]: ws },
      items: { data: [{ price: { lookup_key: "peal_accounts" } }] },
    },
  },
});

const invoicePaid = JSON.stringify({
  id: "evt_synthetic_inv_paid",
  object: "event",
  type: "invoice.paid",
  created: 1_795_000_100,
  data: {
    object: {
      id: "in_synthetic_corr",
      customer: "cus_synthetic_corr",
      total: 2_400,
      amount_paid: 2_400,
      tax: 400,
      currency: "usd",
      parent: { subscription_details: { metadata: { [customerKey]: ws } } },
    },
  },
});

const invoiceFailed = JSON.stringify({
  id: "evt_synthetic_inv_failed",
  object: "event",
  type: "invoice.payment_failed",
  created: 1_795_000_200,
  data: {
    object: {
      id: "in_synthetic_failed",
      customer: "cus_synthetic_corr",
      total: 2_400,
      amount_due: 2_400,
      currency: "usd",
      attempt_count: 2,
      parent: { subscription_details: { metadata: { [customerKey]: ws } } },
    },
  },
});

const chargeRefunded = JSON.stringify({
  id: "evt_synthetic_charge_refunded",
  object: "event",
  type: "charge.refunded",
  created: 1_795_000_300,
  data: {
    object: {
      id: "ch_synthetic_corr",
      customer: "cus_synthetic_corr",
      amount_refunded: 600,
      currency: "usd",
      metadata: { [customerKey]: ws },
    },
  },
});

const refundFailed = JSON.stringify({
  id: "evt_synthetic_refund_failed",
  object: "event",
  type: "refund.failed",
  created: 1_795_000_400,
  data: {
    object: {
      id: "re_synthetic_corr",
      amount: 600,
      currency: "usd",
      failure_reason: "expired_or_canceled_card",
    },
  },
});

describe("Stripe billing correlation with PostHog and Axiom", () => {
  it.live(
    "emits correlated PostHog billing events, group identifies, deterministic replay UUIDs, and Axiom span attributes with zero PII",
    () =>
      Effect.gen(function* () {
        const api = yield* fakeHttp(fakePostHog);
        const tracer = collectingTracer();

        yield* Effect.gen(function* () {
          const billing = yield* InternalApi.Client;
          yield* billing.AddWorkspace(
            { workspaceId: ws, customerId: ws },
            { commandId: `enrol:${ws}`, consistency: "strong" },
          );

          const subscriptionFirst = yield* deliver(subscriptionCreated);
          assert.deepStrictEqual(subscriptionFirst, {
            status: 200,
            outcome: "subscription",
          });
          // Replay the same subscription webhook: PostHog UUID must stay identical for deduplication.
          const subscriptionReplay = yield* deliver(subscriptionCreated);
          assert.deepStrictEqual(subscriptionReplay, {
            status: 200,
            outcome: "subscription",
          });

          const paymentFirst = yield* deliver(invoicePaid);
          assert.deepStrictEqual(paymentFirst, {
            status: 200,
            outcome: "payment",
          });
          // Replay the same invoice webhook: PostHog UUID must stay identical.
          const paymentReplay = yield* deliver(invoicePaid);
          assert.deepStrictEqual(paymentReplay, {
            status: 200,
            outcome: "payment",
          });

          const paymentFailed = yield* deliver(invoiceFailed);
          assert.deepStrictEqual(paymentFailed, {
            status: 200,
            outcome: "paymentFailed",
          });
          const refund = yield* deliver(chargeRefunded);
          assert.deepStrictEqual(refund, {
            status: 200,
            outcome: "refund",
          });
          const creditProblem = yield* deliver(refundFailed);
          assert.deepStrictEqual(creditProblem, {
            status: 200,
            outcome: "creditProblem",
          });
        }).pipe(
          Effect.scoped,
          Effect.provide([billingWorld(MemoryPayments), posthogLayer(api.url), tracer.layer]),
        );

        const events = capturedEvents(api.received);

        // 1. Subscription events (sent twice, identical deterministic UUID)
        const subEvents = events.filter((e) => e.event === "billing_subscription_changed");
        assert.strictEqual(subEvents.length, 2);
        assert.strictEqual(subEvents[0]?.uuid, subEvents[1]?.uuid);
        assert.isDefined(subEvents[0]);
        const subProps = subEvents[0].properties;
        assert.strictEqual(subProps["stripe_customer_id"], "cus_synthetic_corr");
        assert.strictEqual(subProps["stripe_subscription_id"], "sub_synthetic_corr");
        assert.strictEqual(subProps["billing_account_id"], ws);
        assert.strictEqual(subProps["workspace_id"], ws);
        assert.strictEqual(subProps["plan"], "payAsYouGo");
        assert.deepStrictEqual(subProps["$groups"], { workspace: ws, billing_account: ws });

        // 2. Invoice paid events (sent twice, identical deterministic UUID, non-PII minor units)
        const paidEvents = events.filter((e) => e.event === "billing_invoice_paid");
        assert.strictEqual(paidEvents.length, 2);
        assert.strictEqual(paidEvents[0]?.uuid, paidEvents[1]?.uuid);
        assert.isDefined(paidEvents[0]);
        const paidProps = paidEvents[0].properties;
        assert.strictEqual(paidProps["amount_cents"], 2_400);
        assert.strictEqual(paidProps["tax_cents"], 400);
        assert.strictEqual(paidProps["currency"], "usd");
        assert.strictEqual(paidProps["stripe_invoice_id"], "in_synthetic_corr");

        // 3. Payment failed, charge refunded, and refund failed events
        const failedEvent = events.find((e) => e.event === "billing_payment_failed");
        assert.isDefined(failedEvent);
        const failedProps = failedEvent.properties;
        assert.strictEqual(failedProps["attempt_count"], 2);

        const refundedEvent = events.find((e) => e.event === "billing_refund_recorded");
        assert.isDefined(refundedEvent);
        const refundedProps = refundedEvent.properties;
        assert.strictEqual(refundedProps["amount_cents"], 600);

        const refundFailedEvent = events.find((e) => e.event === "billing_refund_failed");
        assert.isDefined(refundFailedEvent);
        const refundFailedProps = refundFailedEvent.properties;
        assert.strictEqual(refundFailedProps["reason"], "expired_or_canceled_card");

        // 4. $groupidentify attaches stripe_customer_id & stripe_subscription_id to billing_account
        const groupIdentifies = events.filter((e) => e.event === "$groupidentify");
        const billingIdentify = groupIdentifies.find((e) => {
          const props = e.properties;
          const set = props["$group_set"] as Schema.JsonObject | undefined;
          return props["$group_type"] === "billing_account" && set?.["stripe_subscription_id"];
        });
        assert.isDefined(billingIdentify);
        const billingIdentifyProps = billingIdentify.properties;
        const billingSet = billingIdentifyProps["$group_set"] as Schema.JsonObject;
        assert.strictEqual(billingSet["stripe_customer_id"], "cus_synthetic_corr");
        assert.strictEqual(billingSet["stripe_subscription_id"], "sub_synthetic_corr");
        assert.strictEqual(billingSet["plan"], "payAsYouGo");

        // 5. Axiom spans carry Stripe & Peal correlation attributes
        const webhookSpan = tracer.spans.find(
          (s) =>
            s.name === "Peal.Billing.receiveEvent" &&
            s.attributes.get("stripe.event_id") === "evt_synthetic_sub_created",
        );
        assert.isDefined(webhookSpan);
        assert.strictEqual(webhookSpan?.attributes.get("stripe.customer_id"), "cus_synthetic_corr");
        assert.strictEqual(
          webhookSpan?.attributes.get("stripe.subscription_id"),
          "sub_synthetic_corr",
        );
        assert.strictEqual(webhookSpan?.attributes.get("peal.workspace_id"), ws);
        assert.strictEqual(webhookSpan?.attributes.get("peal.billing_account_id"), ws);

        // 6. Zero PII keys anywhere in emitted PostHog JSON
        const serialized = JSON.stringify(events).toLowerCase();
        for (const forbidden of ["email", "card_number", "billing_address", "phone"]) {
          assert.isFalse(serialized.includes(`"${forbidden}"`), `unexpected key ${forbidden}`);
        }
      }),
  );

  it.live("emits billing_meter_reported with deterministic UUID and stripe.customer_id span", () =>
    Effect.gen(function* () {
      const api = yield* fakeHttp(fakePostHog);
      const tracer = collectingTracer();

      yield* Effect.acquireUseRelease(
        Effect.promise(() => fakeProvider({})),
        (provider) =>
          Effect.gen(function* () {
            const payments = yield* Payments;
            const at = DateTime.makeUnsafe(1_795_001_000_000);
            const report = {
              identifier: "meter-synthetic-account-day-1",
              providerCustomerId: "cus_synthetic_meter",
              value: 4,
              at,
            };
            yield* payments.reportAccountDays(report);
            // Replay same identifier: UUID stays identical.
            yield* payments.reportAccountDays(report);
          }).pipe(
            Effect.scoped,
            Effect.provide([
              RuntimeContext.phantom,
              stripePayments(stripeSettingsAt(provider.url)),
              posthogLayer(api.url),
              tracer.layer,
            ]),
          ),
        (provider) => Effect.promise(() => provider.close()),
      );

      const meterEvents = capturedEvents(api.received).filter(
        (e) => e.event === "billing_meter_reported",
      );
      assert.strictEqual(meterEvents.length, 2);
      assert.strictEqual(meterEvents[0]?.uuid, meterEvents[1]?.uuid);
      assert.isDefined(meterEvents[0]);
      const props = meterEvents[0].properties;
      assert.strictEqual(props["stripe_customer_id"], "cus_synthetic_meter");
      assert.strictEqual(props["value"], 4);
      assert.strictEqual(props["outcome"], "ok");

      const span = tracer.spans.find((s) => s.name === "Peal.Billing.meterEvent");
      assert.isDefined(span);
      assert.strictEqual(span?.attributes.get("stripe.customer_id"), "cus_synthetic_meter");
    }),
  );

  it.effect("enforces 0% revenue, subscription, meter, and customer-linkage drift", () =>
    Effect.sync(() => {
      const clean = reconcileBillingRevenue({
        stripeCustomers: [{ stripeCustomerId: "cus_syn_1", pealCustomerId: "ws-syn-1" }],
        posthogBillingAccountIds: ["ws-syn-1"],
        stripePaidInvoices: [
          { invoiceId: "in_1", billingAccountId: "ws-syn-1", amountCents: 2_400, currency: "usd" },
        ],
        posthogPaidInvoices: [
          { invoiceId: "in_1", billingAccountId: "ws-syn-1", amountCents: 2_400, currency: "usd" },
        ],
        stripeActiveSubscriptions: [
          { subscriptionId: "sub_1", billingAccountId: "ws-syn-1", status: "active" },
        ],
        domainActiveSubscriptions: [
          { subscriptionId: "sub_1", billingAccountId: "ws-syn-1", status: "active" },
        ],
        stripeMeterUsage: [{ billingAccountId: "ws-syn-1", meter: "peal_accounts", totalValue: 7 }],
        posthogMeterUsage: [
          { billingAccountId: "ws-syn-1", meter: "peal_accounts", totalValue: 7 },
        ],
      });
      assert.isTrue(clean.ok);
      assert.strictEqual(clean.revenueDriftCents, 0);
      assert.strictEqual(clean.subscriptionDriftCount, 0);
      assert.strictEqual(clean.meterDriftTotal, 0);
      assert.deepStrictEqual(clean.orphanedStripeCustomers, []);
      assert.deepStrictEqual(clean.orphanedBillingAccounts, []);

      // 1-cent revenue drift turns reconciliation red.
      const drifted = reconcileBillingRevenue({
        stripeCustomers: [{ stripeCustomerId: "cus_syn_1", pealCustomerId: "ws-syn-1" }],
        posthogBillingAccountIds: ["ws-syn-1"],
        stripePaidInvoices: [
          { invoiceId: "in_1", billingAccountId: "ws-syn-1", amountCents: 2_400, currency: "usd" },
        ],
        posthogPaidInvoices: [
          { invoiceId: "in_1", billingAccountId: "ws-syn-1", amountCents: 2_399, currency: "usd" },
        ],
        stripeActiveSubscriptions: [],
        domainActiveSubscriptions: [],
        stripeMeterUsage: [],
        posthogMeterUsage: [],
      });
      assert.isFalse(drifted.ok);
      assert.strictEqual(drifted.revenueDriftCents, 1);

      // Orphaned Stripe customer (missing peal_customer) & orphaned PostHog billing account turn red.
      const orphaned = reconcileBillingRevenue({
        stripeCustomers: [{ stripeCustomerId: "cus_orphan", pealCustomerId: null }],
        posthogBillingAccountIds: ["ws-unlinked"],
        stripePaidInvoices: [
          { invoiceId: "in_missing", billingAccountId: "ws-1", amountCents: 500, currency: "usd" },
        ],
        posthogPaidInvoices: [],
        stripeActiveSubscriptions: [
          { subscriptionId: "sub_extra", billingAccountId: "ws-1", status: "active" },
        ],
        domainActiveSubscriptions: [],
        stripeMeterUsage: [{ billingAccountId: "ws-1", meter: "peal_accounts", totalValue: 3 }],
        posthogMeterUsage: [{ billingAccountId: "ws-1", meter: "peal_accounts", totalValue: 1 }],
      });
      assert.isFalse(orphaned.ok);
      assert.deepStrictEqual(orphaned.orphanedStripeCustomers, ["cus_orphan"]);
      assert.deepStrictEqual(orphaned.orphanedBillingAccounts, ["ws-unlinked"]);
      assert.deepStrictEqual(orphaned.missingPosthogInvoiceIds, ["in_missing"]);
      assert.strictEqual(orphaned.subscriptionDriftCount, 1);
      assert.strictEqual(orphaned.meterDriftTotal, 2);
    }),
  );

  it.effect("canonical Stripe HogQL views select zero PII columns and join on peal_customer", () =>
    Effect.sync(() => {
      assert.strictEqual(stripeHogQlViews.length, 4);
      for (const view of stripeHogQlViews) {
        const lower = view.query.toLowerCase();
        for (const forbidden of forbiddenHogQlIdentifiers) {
          assert.isFalse(
            lower.includes(forbidden),
            `HogQL view ${view.name} must not reference ${forbidden}`,
          );
        }
      }
      const revenue = stripeHogQlViews.find((v) => v.name === "peal_billing_account_revenue");
      assert.isDefined(revenue);
      assert.isTrue(revenue?.query.includes(customerKey));
      const recon = stripeHogQlViews.find((v) => v.name === "peal_stripe_posthog_reconciliation");
      assert.isDefined(recon);
      assert.isTrue(recon?.query.includes("billing_invoice_paid"));
    }),
  );
});
