import { credentials as posthogCredentials } from "@distilled.cloud/posthog/Credentials";
import * as PosthogQuery from "@distilled.cloud/posthog/query";
import { Retry } from "@distilled.cloud/stripe";
import {
  GetBillingMeterEventSummaries,
  GetBillingMeters,
  GetCustomers,
  GetInvoices,
  GetSubscriptions,
} from "@distilled.cloud/stripe/stripe";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { customerKey, idOf } from "../Billing/ProviderEvent.ts";
import { type StripeSettings, stripeClient, stripeSettings } from "../Billing/StripeSettings.ts";
import { billingReconciliationDrift, billingReconciliationRuns } from "../DomainMetrics.ts";
import { type Erasure, ProductAnalyticsSettings } from "./ProductAnalyticsSettings.ts";
import {
  type ActiveSubscriptionRecord,
  type MeterUsageRecord,
  type PaidInvoiceRecord,
  type ReconciliationInput,
  type ReconciliationReport,
  type StripeCustomerRecord,
  reconcileBillingRevenue,
} from "./StripeReconciliation.ts";

/** Rolling lookback window for scheduled Stripe <-> PostHog reconciliation. */
export const reconciliationWindowDays = 30;

const requestTimeout = Duration.seconds(20);
const maxPages = 20;
const pageSize = 100;

const decodeWorkspaceId = Schema.decodeUnknownOption(WorkspaceId);

/** Typed error for upstream collection failures during reconciliation. */
export class ReconciliationCollectionError extends Schema.TaggedError<
  ReconciliationCollectionError,
  { readonly brand: unique symbol }
>()("ReconciliationCollectionError", {
  source: Schema.Literals(["stripe", "posthog", "billing"]),
  cause: Schema.Unknown,
}) {}

/** Sources collected before passing into {@link reconcileBillingRevenue}. */
export interface ReconciliationSources {
  readonly collect: (window: {
    readonly since: DateTime.Utc;
    readonly until: DateTime.Utc;
  }) => Effect.Effect<ReconciliationInput, ReconciliationCollectionError>;
}

const alignMinute = (epochSeconds: number) => Math.floor(epochSeconds / 60) * 60;

const paginateStripe = <T extends { readonly id?: string | undefined }, E>(
  fetchPage: (startingAfter?: string) => Effect.Effect<
    {
      readonly data: ReadonlyArray<T>;
      readonly has_more: boolean;
    },
    E
  >,
): Effect.Effect<ReadonlyArray<T>, E> =>
  Effect.gen(function* () {
    const items: Array<T> = [];
    let cursor: string | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const res = yield* fetchPage(cursor);
      items.push(...res.data);
      if (!res.has_more || res.data.length === 0) break;
      cursor = res.data[res.data.length - 1]?.id;
      if (cursor === undefined) break;
    }

    return items;
  });

/**
 * Stripe-backed PostHog billing events whose `billing_account_id` must link to
 * a Stripe customer (`peal_customer` metadata). Free-tier workspace events also
 * carry `billing_account_id = workspaceId` without a Stripe customer and must
 * not trigger false-positive orphan drift.
 */
export const stripeBackedBillingEvents: ReadonlyArray<string> = [
  "billing_invoice_paid",
  "billing_subscription_changed",
  "billing_refund_recorded",
  "billing_payment_failed",
  "billing_meter_reported",
];

/** Builds the HogQL query listing Stripe-backed PostHog billing accounts in a window. */
export const posthogStripeBillingAccountsQuery = (sinceSql: string, untilSql: string): string =>
  [
    "SELECT DISTINCT toString(properties.billing_account_id)",
    "FROM events",
    `WHERE event IN (${stripeBackedBillingEvents.map((name) => `'${name}'`).join(", ")})`,
    `  AND timestamp >= toDateTime('${sinceSql}') AND timestamp < toDateTime('${untilSql}')`,
    "  AND properties.billing_account_id IS NOT NULL",
    "  AND toString(properties.billing_account_id) != ''",
    "LIMIT 10000",
  ].join("\n");

const decodeHogqlRow = Schema.decodeUnknownOption(Schema.Array(Schema.Json));

const hogqlRows = (
  projectId: string,
  sql: string,
): Effect.Effect<
  ReadonlyArray<ReadonlyArray<Schema.Json>>,
  ReconciliationCollectionError,
  Effect.Services<ReturnType<typeof PosthogQuery.createQuery>>
> =>
  PosthogQuery.createQuery({
    project_id: projectId,
    refresh: "blocking",
    query: {
      kind: "HogQLQuery",
      query: sql,
    },
  }).pipe(
    Effect.timeout(requestTimeout),
    Effect.mapBoth({
      onFailure: (cause) => new ReconciliationCollectionError({ source: "posthog", cause }),
      onSuccess: (response) => {
        if (!Predicate.hasProperty(response, "results")) {
          return [] as ReadonlyArray<ReadonlyArray<Schema.Json>>;
        }
        const results = response.results;
        return Array.isArray(results)
          ? results.flatMap((row) => Option.toArray(decodeHogqlRow(row)))
          : [];
      },
    }),
  );

const asString = (value: Schema.Json | undefined): string | null =>
  Predicate.isString(value) && value.trim() !== "" ? value.trim() : null;

const asNumber = (value: Schema.Json | undefined): number => {
  if (Predicate.isNumber(value) && Number.isFinite(value)) return value;
  if (Predicate.isString(value)) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
};

const formatHogqlTimestamp = (instant: DateTime.Utc) =>
  DateTime.formatIso(instant).replace("T", " ").replace("Z", "");

/**
 * Live reconciliation source reading Stripe (customers, paid invoices, active
 * subscriptions, active billing meter summaries), PostHog (non-PII HogQL event
 * queries), and Peal's Billing domain (`CustomerSubscriptions`).
 */
export const liveReconciliationSources = (
  stripe: StripeSettings,
  posthog: Erasure,
  billing: Effect.Success<typeof BillingInternalApi.Client>,
): ReconciliationSources => {
  const stripeLayer = stripeClient(stripe);
  const posthogLayer = Layer.merge(
    posthogCredentials({ apiKey: posthog.personalKey, apiBaseUrl: posthog.appHost }),
    FetchHttpClient.layer,
  );

  const runStripe = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Retry.none,
      Effect.timeout(requestTimeout),
      Effect.mapError((cause) => new ReconciliationCollectionError({ source: "stripe", cause })),
      Effect.provide(stripeLayer as Layer.Layer<R>),
    );

  const runPosthog = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provide(posthogLayer as Layer.Layer<R>));

  return {
    collect: ({ since, until }) =>
      Effect.gen(function* () {
        const sinceSeconds = alignMinute(Math.floor(DateTime.toEpochMillis(since) / 1000));
        const untilSeconds = alignMinute(Math.floor(DateTime.toEpochMillis(until) / 1000));
        const sinceSql = formatHogqlTimestamp(since);
        const untilSql = formatHogqlTimestamp(until);

        const rawCustomers = yield* paginateStripe((starting_after) =>
          GetCustomers({
            limit: pageSize,
            ...(starting_after === undefined ? {} : { starting_after }),
          }).pipe(runStripe),
        );

        const stripeCustomers: Array<StripeCustomerRecord> = rawCustomers.map((customer) => {
          const rawKey = customer.metadata?.[customerKey];
          const pealCustomerId =
            Predicate.isString(rawKey) && rawKey.trim() !== "" ? rawKey.trim() : null;
          return { stripeCustomerId: customer.id, pealCustomerId };
        });

        const pealByStripeCustomer = new Map<string, string>();
        const knownCustomerIds: Array<WorkspaceId> = [];
        for (const customer of stripeCustomers) {
          if (customer.pealCustomerId === null) continue;
          pealByStripeCustomer.set(customer.stripeCustomerId, customer.pealCustomerId);
          const decoded = decodeWorkspaceId(customer.pealCustomerId);
          if (Option.isSome(decoded)) knownCustomerIds.push(decoded.value);
        }

        const rawInvoices = yield* paginateStripe((starting_after) =>
          GetInvoices({
            status: "paid",
            created: { gte: sinceSeconds, lt: untilSeconds },
            limit: pageSize,
            ...(starting_after === undefined ? {} : { starting_after }),
          }).pipe(runStripe),
        );

        const stripePaidInvoices: Array<PaidInvoiceRecord> = [];
        for (const invoice of rawInvoices) {
          if (!Predicate.isString(invoice.id) || invoice.customer === null) continue;
          const stripeCustomerId = idOf(invoice.customer);
          const billingAccountId =
            stripeCustomerId === null ? undefined : pealByStripeCustomer.get(stripeCustomerId);
          if (billingAccountId === undefined) continue;
          const amountCents = Math.max(invoice.total, invoice.amount_paid);
          stripePaidInvoices.push({
            invoiceId: invoice.id,
            billingAccountId,
            amountCents,
            currency: invoice.currency.toLowerCase(),
          });
        }

        const rawSubscriptions = yield* paginateStripe((starting_after) =>
          GetSubscriptions({
            status: "active",
            limit: pageSize,
            ...(starting_after === undefined ? {} : { starting_after }),
          }).pipe(runStripe),
        );

        const stripeActiveSubscriptions: Array<ActiveSubscriptionRecord> = [];
        for (const sub of rawSubscriptions) {
          const fromSubMeta = sub.metadata?.[customerKey];
          const stripeCustomerId = idOf(sub.customer);
          let billingAccountId: string | undefined;
          if (Predicate.isString(fromSubMeta) && fromSubMeta.trim() !== "") {
            billingAccountId = fromSubMeta.trim();
          } else if (stripeCustomerId !== null) {
            billingAccountId = pealByStripeCustomer.get(stripeCustomerId);
          }
          if (billingAccountId === undefined) continue;
          stripeActiveSubscriptions.push({
            subscriptionId: sub.id,
            billingAccountId,
            status: sub.status,
          });
        }

        const domainResult =
          knownCustomerIds.length === 0
            ? { subscriptions: [] }
            : yield* billing
                .CustomerSubscriptions({ customerIds: knownCustomerIds })
                .pipe(
                  Effect.mapError(
                    (cause) => new ReconciliationCollectionError({ source: "billing", cause }),
                  ),
                );
        const domainActiveSubscriptions: Array<ActiveSubscriptionRecord> =
          domainResult.subscriptions
            .filter((sub) => sub.status === "active")
            .map((sub) => ({
              subscriptionId: sub.subscriptionId,
              billingAccountId: sub.billingAccountId,
              status: sub.status,
            }));

        const rawMeters = yield* paginateStripe((starting_after) =>
          GetBillingMeters({
            status: "active",
            limit: pageSize,
            ...(starting_after === undefined ? {} : { starting_after }),
          }).pipe(runStripe),
        );

        const stripeMeterUsage: Array<MeterUsageRecord> = [];
        if (untilSeconds > sinceSeconds) {
          for (const meter of rawMeters) {
            for (const customer of stripeCustomers) {
              if (customer.pealCustomerId === null) continue;
              const summaries = yield* GetBillingMeterEventSummaries({
                id: meter.id,
                customer: customer.stripeCustomerId,
                start_time: sinceSeconds,
                end_time: untilSeconds,
                limit: pageSize,
              }).pipe(runStripe);
              const totalValue = summaries.data.reduce((sum, s) => sum + s.aggregated_value, 0);
              if (totalValue > 0) {
                stripeMeterUsage.push({
                  billingAccountId: customer.pealCustomerId,
                  meter: meter.event_name,
                  totalValue,
                });
              }
            }
          }
        }

        const [accountRows, invoiceRows, meterRows] = yield* Effect.all(
          [
            hogqlRows(
              posthog.projectId,
              posthogStripeBillingAccountsQuery(sinceSql, untilSql),
            ).pipe(runPosthog),
            hogqlRows(
              posthog.projectId,
              [
                "SELECT",
                "  toString(properties.stripe_invoice_id),",
                "  toString(properties.billing_account_id),",
                "  toInt64OrZero(toString(properties.amount_cents)),",
                "  lower(toString(properties.currency))",
                "FROM events",
                "WHERE event = 'billing_invoice_paid'",
                `  AND timestamp >= toDateTime('${sinceSql}') AND timestamp < toDateTime('${untilSql}')`,
                "  AND properties.stripe_invoice_id IS NOT NULL",
                "LIMIT 10000",
              ].join("\n"),
            ).pipe(runPosthog),
            hogqlRows(
              posthog.projectId,
              [
                "SELECT",
                "  toString(properties.stripe_customer_id),",
                "  toString(properties.meter),",
                "  sum(toFloat64OrZero(toString(properties.value)))",
                "FROM events",
                "WHERE event = 'billing_meter_reported'",
                "  AND toString(properties.outcome) = 'ok'",
                `  AND timestamp >= toDateTime('${sinceSql}') AND timestamp < toDateTime('${untilSql}')`,
                "GROUP BY properties.stripe_customer_id, properties.meter",
                "LIMIT 10000",
              ].join("\n"),
            ).pipe(runPosthog),
          ],
          { concurrency: 1 },
        );

        const posthogBillingAccountIds = accountRows
          .map((row) => asString(row[0]))
          .filter((id): id is string => id !== null);

        const posthogPaidInvoices: Array<PaidInvoiceRecord> = [];
        for (const row of invoiceRows) {
          const invoiceId = asString(row[0]);
          const billingAccountId = asString(row[1]);
          if (invoiceId === null || billingAccountId === null) continue;
          posthogPaidInvoices.push({
            invoiceId,
            billingAccountId,
            amountCents: asNumber(row[2]),
            currency: asString(row[3]) ?? "usd",
          });
        }

        const posthogMeterUsage: Array<MeterUsageRecord> = [];
        for (const row of meterRows) {
          const stripeCustomerId = asString(row[0]);
          const meter = asString(row[1]);
          const totalValue = asNumber(row[2]);
          if (stripeCustomerId === null || meter === null || totalValue <= 0) continue;
          const billingAccountId = pealByStripeCustomer.get(stripeCustomerId);
          if (billingAccountId === undefined) continue;
          posthogMeterUsage.push({ billingAccountId, meter, totalValue });
        }

        return {
          stripeCustomers,
          posthogBillingAccountIds,
          stripePaidInvoices,
          posthogPaidInvoices,
          stripeActiveSubscriptions,
          domainActiveSubscriptions,
          stripeMeterUsage,
          posthogMeterUsage,
        };
      }),
  };
};

const recordDriftMetrics = (report: ReconciliationReport): Effect.Effect<void> =>
  Effect.all(
    [
      Metric.update(
        Metric.withAttributes(billingReconciliationDrift, { kind: "revenue_cents" }),
        Math.abs(report.revenueDriftCents),
      ),
      Metric.update(
        Metric.withAttributes(billingReconciliationDrift, { kind: "missing_invoices" }),
        report.missingPosthogInvoiceIds.length,
      ),
      Metric.update(
        Metric.withAttributes(billingReconciliationDrift, { kind: "extra_invoices" }),
        report.extraPosthogInvoiceIds.length,
      ),
      Metric.update(
        Metric.withAttributes(billingReconciliationDrift, { kind: "subscriptions" }),
        report.subscriptionDriftCount,
      ),
      Metric.update(
        Metric.withAttributes(billingReconciliationDrift, { kind: "meters" }),
        report.meterDriftTotal,
      ),
      Metric.update(
        Metric.withAttributes(billingReconciliationDrift, { kind: "orphaned_stripe_customers" }),
        report.orphanedStripeCustomers.length,
      ),
      Metric.update(
        Metric.withAttributes(billingReconciliationDrift, { kind: "orphaned_billing_accounts" }),
        report.orphanedBillingAccounts.length,
      ),
    ],
    { concurrency: 1, discard: true },
  );

/**
 * Runs Stripe <-> PostHog <-> Billing domain reconciliation over a 30-day
 * window ending at `now`, updating bounded-cardinality reconciliation metrics
 * and logging a non-PII summary (warning on any drift).
 */
export const runReconciliationWith = (
  now: DateTime.Utc,
  sources: ReconciliationSources,
): Effect.Effect<ReconciliationReport | null> =>
  Effect.gen(function* () {
    const since = DateTime.subtract(now, { days: reconciliationWindowDays });
    const input = yield* sources.collect({ since, until: now });
    const report = reconcileBillingRevenue(input);
    yield* recordDriftMetrics(report);
    yield* Metric.update(
      Metric.withAttributes(billingReconciliationRuns, { outcome: report.ok ? "ok" : "drift" }),
      1,
    );
    yield* (report.ok ? Effect.logInfo : Effect.logWarning)(
      report.ok
        ? "Stripe billing reconciliation finished with zero drift"
        : "Stripe billing reconciliation detected drift",
    ).pipe(
      Effect.annotateLogs({
        ok: report.ok,
        stripeRevenueCents: report.stripeRevenueCents,
        posthogRevenueCents: report.posthogRevenueCents,
        revenueDriftCents: report.revenueDriftCents,
        missingPosthogInvoices: report.missingPosthogInvoiceIds.length,
        extraPosthogInvoices: report.extraPosthogInvoiceIds.length,
        subscriptionDriftCount: report.subscriptionDriftCount,
        meterDriftTotal: report.meterDriftTotal,
        orphanedStripeCustomers: report.orphanedStripeCustomers.length,
        orphanedBillingAccounts: report.orphanedBillingAccounts.length,
      }),
    );

    return report;
  }).pipe(
    Effect.catchCause((cause) =>
      Metric.update(Metric.withAttributes(billingReconciliationRuns, { outcome: "error" }), 1).pipe(
        Effect.andThen(Effect.logError("Stripe billing reconciliation failed", cause)),
        Effect.as(null),
      ),
    ),
    Effect.withSpan("Peal.Billing.reconciliation"),
  );

/**
 * Scheduled job entry point: reads Stripe and PostHog settings from config,
 * skips cleanly when billing or PostHog query credentials are not configured,
 * and otherwise reconciles the trailing 30-day window.
 */
export const runStripeReconciliation = (now: DateTime.Utc) =>
  Effect.gen(function* () {
    const stripe = yield* stripeSettings.pipe(Effect.orElseSucceed(() => Option.none()));
    const analytics = yield* ProductAnalyticsSettings;
    const posthog = Option.flatMap(analytics, (s) => s.erasure);
    if (Option.isNone(stripe) || Option.isNone(posthog)) {
      yield* Metric.update(
        Metric.withAttributes(billingReconciliationRuns, { outcome: "skipped" }),
        1,
      );
      yield* Effect.logInfo(
        "Stripe billing reconciliation skipped because Stripe or PostHog query credentials are unset",
      );
      return null;
    }
    const billing = yield* BillingInternalApi.Client;
    return yield* runReconciliationWith(
      now,
      liveReconciliationSources(stripe.value, posthog.value, billing),
    );
  }).pipe(
    Effect.catchTag("ConfigError", () =>
      Metric.update(
        Metric.withAttributes(billingReconciliationRuns, { outcome: "skipped" }),
        1,
      ).pipe(
        Effect.andThen(
          Effect.logInfo(
            "Stripe billing reconciliation skipped because PostHog query config is incomplete",
          ),
        ),
        Effect.as(null),
      ),
    ),
  );
