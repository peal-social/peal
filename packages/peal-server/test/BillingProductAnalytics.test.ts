import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Tracer from "effect/Tracer";
import { InternalApi } from "peal-domain-billing/InternalApi.api";
import { Payments } from "peal-domain-billing/Payments.external";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemoryPayments } from "../src/Billing/MemoryPayments.ts";
import { customerKey } from "../src/Billing/ProviderEvent.ts";
import { receiveEvent } from "../src/Billing/StripeEvents.ts";
import { stripePayments } from "../src/Billing/StripePayments.ts";
import { PostHogProductAnalytics } from "../src/ProductAnalytics/PostHogProductAnalytics.ts";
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

const capturedEvents = (received: ReadonlyArray<Received>) =>
  received
    .filter((request) => request.path === "/i/v1/analytics/events")
    .flatMap(
      (request) => (request.body as { batch: ReadonlyArray<Record<string, unknown>> }).batch,
    );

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

          assert.deepStrictEqual(yield* deliver(subscriptionCreated), {
            status: 200,
            outcome: "subscription",
          });
          // Replay the same subscription webhook: PostHog UUID must stay identical for deduplication.
          assert.deepStrictEqual(yield* deliver(subscriptionCreated), {
            status: 200,
            outcome: "subscription",
          });

          assert.deepStrictEqual(yield* deliver(invoicePaid), {
            status: 200,
            outcome: "payment",
          });
          // Replay the same invoice webhook: PostHog UUID must stay identical.
          assert.deepStrictEqual(yield* deliver(invoicePaid), {
            status: 200,
            outcome: "payment",
          });

          assert.deepStrictEqual(yield* deliver(invoiceFailed), {
            status: 200,
            outcome: "paymentFailed",
          });
          assert.deepStrictEqual(yield* deliver(chargeRefunded), {
            status: 200,
            outcome: "refund",
          });
          assert.deepStrictEqual(yield* deliver(refundFailed), {
            status: 200,
            outcome: "creditProblem",
          });
        }).pipe(
          Effect.scoped,
          Effect.provide(
            Layer.mergeAll(billingWorld(MemoryPayments), posthogLayer(api.url), tracer.layer),
          ),
        );

        const events = capturedEvents(api.received);

        // 1. Subscription events (sent twice, identical deterministic UUID)
        const subEvents = events.filter((e) => e["event"] === "billing_subscription_changed");
        assert.strictEqual(subEvents.length, 2);
        assert.strictEqual(subEvents[0]?.["uuid"], subEvents[1]?.["uuid"]);
        const subProps = subEvents[0]?.["properties"] as Record<string, unknown>;
        assert.strictEqual(subProps["stripe_customer_id"], "cus_synthetic_corr");
        assert.strictEqual(subProps["stripe_subscription_id"], "sub_synthetic_corr");
        assert.strictEqual(subProps["billing_account_id"], ws);
        assert.strictEqual(subProps["workspace_id"], ws);
        assert.strictEqual(subProps["plan"], "payAsYouGo");
        assert.deepStrictEqual(subProps["$groups"], { workspace: ws, billing_account: ws });

        // 2. Invoice paid events (sent twice, identical deterministic UUID, non-PII minor units)
        const paidEvents = events.filter((e) => e["event"] === "billing_invoice_paid");
        assert.strictEqual(paidEvents.length, 2);
        assert.strictEqual(paidEvents[0]?.["uuid"], paidEvents[1]?.["uuid"]);
        const paidProps = paidEvents[0]?.["properties"] as Record<string, unknown>;
        assert.strictEqual(paidProps["amount_cents"], 2_400);
        assert.strictEqual(paidProps["tax_cents"], 400);
        assert.strictEqual(paidProps["currency"], "usd");
        assert.strictEqual(paidProps["stripe_invoice_id"], "in_synthetic_corr");

        // 3. Payment failed, charge refunded, and refund failed events
        const failedEvent = events.find((e) => e["event"] === "billing_payment_failed");
        assert.isDefined(failedEvent);
        const failedProps = failedEvent["properties"] as Record<string, unknown>;
        assert.strictEqual(failedProps["attempt_count"], 2);

        const refundedEvent = events.find((e) => e["event"] === "billing_refund_recorded");
        assert.isDefined(refundedEvent);
        const refundedProps = refundedEvent["properties"] as Record<string, unknown>;
        assert.strictEqual(refundedProps["amount_cents"], 600);

        const refundFailedEvent = events.find((e) => e["event"] === "billing_refund_failed");
        assert.isDefined(refundFailedEvent);
        const refundFailedProps = refundFailedEvent["properties"] as Record<string, unknown>;
        assert.strictEqual(refundFailedProps["reason"], "expired_or_canceled_card");

        // 4. $groupidentify attaches stripe_customer_id & stripe_subscription_id to billing_account
        const groupIdentifies = events.filter((e) => e["event"] === "$groupidentify");
        const billingIdentify = groupIdentifies.find((e) => {
          const props = e["properties"] as Record<string, unknown>;
          const set = props["$group_set"] as Record<string, unknown> | undefined;
          return props["$group_type"] === "billing_account" && set?.["stripe_subscription_id"];
        });
        assert.isDefined(billingIdentify);
        const billingIdentifyProps = billingIdentify["properties"] as Record<string, unknown>;
        const billingSet = billingIdentifyProps["$group_set"] as Record<string, unknown>;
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
            Effect.provide(
              Layer.mergeAll(
                RuntimeContext.phantom,
                stripePayments(stripeSettingsAt(provider.url)),
                posthogLayer(api.url),
                tracer.layer,
              ),
            ),
          ),
        (provider) => Effect.promise(() => provider.close()),
      );

      const meterEvents = capturedEvents(api.received).filter(
        (e) => e["event"] === "billing_meter_reported",
      );
      assert.strictEqual(meterEvents.length, 2);
      assert.strictEqual(meterEvents[0]?.["uuid"], meterEvents[1]?.["uuid"]);
      const props = meterEvents[0]?.["properties"] as Record<string, unknown>;
      assert.strictEqual(props["stripe_customer_id"], "cus_synthetic_meter");
      assert.strictEqual(props["value"], 4);
      assert.strictEqual(props["outcome"], "ok");

      const span = tracer.spans.find((s) => s.name === "Peal.Billing.meterEvent");
      assert.isDefined(span);
      assert.strictEqual(span?.attributes.get("stripe.customer_id"), "cus_synthetic_meter");
    }),
  );
});
