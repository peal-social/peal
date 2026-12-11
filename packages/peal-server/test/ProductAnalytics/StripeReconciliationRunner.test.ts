import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { billingReconciliationDrift, billingReconciliationRuns } from "../../src/DomainMetrics.ts";
import { jobs } from "../../src/Jobs.ts";
import { pealInMemory } from "../../src/PealLive.ts";
import {
  posthogStripeBillingAccountsQuery,
  ReconciliationCollectionError,
  type ReconciliationSources,
  reconciliationWindowDays,
  runReconciliationWith,
  runStripeReconciliation,
  stripeBackedBillingEvents,
} from "../../src/ProductAnalytics/StripeReconciliationRunner.ts";

describe("StripeReconciliationRunner", () => {
  it.effect("runs 30-day reconciliation and records ok metrics when zero drift", () =>
    Effect.gen(function* () {
      const now = DateTime.makeUnsafe(Date.UTC(2026, 6, 15, 4, 17, 0));
      const seenWindows: Array<{ readonly since: DateTime.Utc; readonly until: DateTime.Utc }> = [];
      const beforeOk = (yield* Metric.value(
        Metric.withAttributes(billingReconciliationRuns, { outcome: "ok" }),
      )).count;

      const sources: ReconciliationSources = {
        collect: (window) => {
          seenWindows.push(window);
          return Effect.succeed({
            stripeCustomers: [{ stripeCustomerId: "cus_ok", pealCustomerId: "ws_ok" }],
            posthogBillingAccountIds: ["ws_ok"],
            stripePaidInvoices: [
              { invoiceId: "in_ok", billingAccountId: "ws_ok", amountCents: 2900, currency: "usd" },
            ],
            posthogPaidInvoices: [
              { invoiceId: "in_ok", billingAccountId: "ws_ok", amountCents: 2900, currency: "usd" },
            ],
            stripeActiveSubscriptions: [
              { subscriptionId: "sub_ok", billingAccountId: "ws_ok", status: "active" },
            ],
            domainActiveSubscriptions: [
              { subscriptionId: "sub_ok", billingAccountId: "ws_ok", status: "active" },
            ],
            stripeMeterUsage: [{ billingAccountId: "ws_ok", meter: "accounts", totalValue: 5 }],
            posthogMeterUsage: [{ billingAccountId: "ws_ok", meter: "accounts", totalValue: 5 }],
          });
        },
      };

      const report = yield* runReconciliationWith(now, sources);
      assert.isNotNull(report);
      assert.isTrue(report.ok);
      assert.strictEqual(seenWindows.length, 1);
      const seenWindow = seenWindows[0]!;
      assert.strictEqual(
        DateTime.toEpochMillis(seenWindow.until) - DateTime.toEpochMillis(seenWindow.since),
        reconciliationWindowDays * 24 * 60 * 60 * 1000,
      );

      const afterOk = (yield* Metric.value(
        Metric.withAttributes(billingReconciliationRuns, { outcome: "ok" }),
      )).count;
      assert.strictEqual(afterOk - beforeOk, 1);

      const revenueDrift = yield* Metric.value(
        Metric.withAttributes(billingReconciliationDrift, { kind: "revenue_cents" }),
      );
      assert.strictEqual(revenueDrift.value, 0);
    }),
  );

  it.effect("records drift outcome and bounded drift gauges when Stripe and PostHog diverge", () =>
    Effect.gen(function* () {
      const now = DateTime.makeUnsafe(Date.UTC(2026, 6, 15, 4, 17, 0));
      const beforeDrift = (yield* Metric.value(
        Metric.withAttributes(billingReconciliationRuns, { outcome: "drift" }),
      )).count;

      const sources: ReconciliationSources = {
        collect: () =>
          Effect.succeed({
            stripeCustomers: [
              { stripeCustomerId: "cus_1", pealCustomerId: "ws_1" },
              { stripeCustomerId: "cus_orphan", pealCustomerId: null },
            ],
            posthogBillingAccountIds: ["ws_1"],
            stripePaidInvoices: [
              { invoiceId: "in_1", billingAccountId: "ws_1", amountCents: 4900, currency: "usd" },
            ],
            posthogPaidInvoices: [],
            stripeActiveSubscriptions: [
              { subscriptionId: "sub_1", billingAccountId: "ws_1", status: "active" },
            ],
            domainActiveSubscriptions: [],
            stripeMeterUsage: [],
            posthogMeterUsage: [],
          }),
      };

      const report = yield* runReconciliationWith(now, sources);
      assert.isNotNull(report);
      assert.isFalse(report.ok);
      assert.strictEqual(report.revenueDriftCents, 4900);
      assert.deepStrictEqual(report.missingPosthogInvoiceIds, ["in_1"]);
      assert.strictEqual(report.subscriptionDriftCount, 1);
      assert.deepStrictEqual(report.orphanedStripeCustomers, ["cus_orphan"]);

      const afterDrift = (yield* Metric.value(
        Metric.withAttributes(billingReconciliationRuns, { outcome: "drift" }),
      )).count;
      assert.strictEqual(afterDrift - beforeDrift, 1);

      const revGauge = yield* Metric.value(
        Metric.withAttributes(billingReconciliationDrift, { kind: "revenue_cents" }),
      );
      const missingGauge = yield* Metric.value(
        Metric.withAttributes(billingReconciliationDrift, { kind: "missing_invoices" }),
      );
      const subGauge = yield* Metric.value(
        Metric.withAttributes(billingReconciliationDrift, { kind: "subscriptions" }),
      );
      const orphanGauge = yield* Metric.value(
        Metric.withAttributes(billingReconciliationDrift, { kind: "orphaned_stripe_customers" }),
      );
      assert.strictEqual(revGauge.value, 4900);
      assert.strictEqual(missingGauge.value, 1);
      assert.strictEqual(subGauge.value, 1);
      assert.strictEqual(orphanGauge.value, 1);
    }),
  );

  it.effect("catches source errors and increments error outcome without crashing cron", () =>
    Effect.gen(function* () {
      const now = DateTime.makeUnsafe(Date.UTC(2026, 6, 15, 4, 17, 0));
      const beforeError = (yield* Metric.value(
        Metric.withAttributes(billingReconciliationRuns, { outcome: "error" }),
      )).count;

      const report = yield* runReconciliationWith(now, {
        collect: () =>
          Effect.fail(
            new ReconciliationCollectionError({
              source: "stripe",
              cause: "synthetic upstream timeout",
            }),
          ),
      });
      assert.isNull(report);

      const afterError = (yield* Metric.value(
        Metric.withAttributes(billingReconciliationRuns, { outcome: "error" }),
      )).count;
      assert.strictEqual(afterError - beforeError, 1);
    }),
  );

  it.effect(
    "skips cleanly when Stripe/PostHog credentials are unset and reads CustomerSubscriptions in-process",
    () =>
      Effect.gen(function* () {
        const host = pealInMemory();
        const now = DateTime.makeUnsafe(Date.UTC(2026, 6, 15, 4, 17, 0));
        const customerId = WorkspaceId.make("ws-reconcile-1");
        const beforeSkipped = (yield* Metric.value(
          Metric.withAttributes(billingReconciliationRuns, { outcome: "skipped" }),
        )).count;

        yield* Effect.gen(function* () {
          const billing = yield* BillingInternalApi.Client;
          yield* billing.AddWorkspace(
            { workspaceId: customerId, customerId },
            { commandId: "enrol:ws-reconcile-1", consistency: "strong" },
          );
          yield* billing.RecordSubscription(
            {
              customerId,
              subscriptionId: "sub_active_1",
              plan: "payAsYouGo",
              status: "active",
              providerCustomerId: "cus_active_1",
              occurredAt: now,
              startedAt: now,
            },
            { commandId: "sub:ws-reconcile-1", consistency: "strong" },
          );

          const res = yield* billing.CustomerSubscriptions({ customerIds: [customerId] });
          assert.deepStrictEqual(res.subscriptions, [
            {
              subscriptionId: "sub_active_1",
              billingAccountId: customerId,
              status: "active",
            },
          ]);

          const report = yield* runStripeReconciliation(now);
          assert.isNull(report);
          yield* jobs.billingReconciliation.run(now);
        }).pipe(
          Effect.provide([
            host.jobs,
            host.clients,
            host.models,
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
          ]),
        );

        const afterSkipped = (yield* Metric.value(
          Metric.withAttributes(billingReconciliationRuns, { outcome: "skipped" }),
        )).count;
        assert.isAtLeast(afterSkipped - beforeSkipped, 2);
      }),
  );

  it("scopes PostHog billing account reconciliation query to Stripe-backed billing events only", () => {
    const sql = posthogStripeBillingAccountsQuery("2026-06-15 00:00:00", "2026-07-15 00:00:00");
    assert.include(sql, "WHERE event IN (");
    for (const eventName of stripeBackedBillingEvents) {
      assert.include(sql, `'${eventName}'`);
    }
    assert.notInclude(sql, "workspace_created");
  });
});
