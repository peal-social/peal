import { customerKey } from "../Billing/ProviderEvent.ts";

/**
 * Canonical PostHog HogQL views joining Stripe Data Warehouse tables
 * (`stripe_customer`, `stripe_subscription`, `stripe_invoice`, `stripe_charge`)
 * with PostHog `groups` (`billing_account`, `workspace`) and server `events`.
 *
 * Privacy invariant: ZERO PII columns are ever selected (no customer name,
 * email, phone, billing address, or card details). Only opaque IDs, currencies,
 * minor-unit integer amounts, plans, statuses, and timestamps.
 */
export interface HogQlViewSpec {
  readonly name: string;
  readonly description: string;
  readonly query: string;
}

export const stripeHogQlViews: ReadonlyArray<HogQlViewSpec> = [
  {
    name: "peal_billing_account_revenue",
    description:
      "Joins Stripe paid invoices and refunds to Peal billing_account groups via metadata.peal_customer / stripe_customer_id (non-PII amounts in minor USD cents).",
    query: [
      "SELECT",
      `  JSONExtractString(c.metadata, '${customerKey}') AS billing_account_id,`,
      "  c.id AS stripe_customer_id,",
      "  toStartOfMonth(i.created_at) AS billing_month,",
      "  lower(i.currency) AS currency,",
      "  countIf(i.status = 'paid') AS paid_invoices,",
      "  sumIf(i.amount_paid, i.status = 'paid') AS gross_paid_cents,",
      "  sumIf(coalesce(i.tax, 0), i.status = 'paid') AS tax_cents",
      "FROM stripe_invoice i",
      "INNER JOIN stripe_customer c ON c.id = i.customer_id",
      `WHERE JSONExtractString(c.metadata, '${customerKey}') != ''`,
      "GROUP BY billing_account_id, stripe_customer_id, billing_month, currency",
    ].join("\n"),
  },
  {
    name: "peal_subscription_standing",
    description:
      "Active and historical Stripe subscriptions keyed by Peal billing_account_id and stripe_subscription_id.",
    query: [
      "SELECT",
      `  coalesce(nullIf(JSONExtractString(s.metadata, '${customerKey}'), ''), JSONExtractString(c.metadata, '${customerKey}')) AS billing_account_id,`,
      "  s.customer_id AS stripe_customer_id,",
      "  s.id AS stripe_subscription_id,",
      "  s.status AS subscription_status,",
      "  s.current_period_start,",
      "  s.current_period_end,",
      "  s.canceled_at",
      "FROM stripe_subscription s",
      "LEFT JOIN stripe_customer c ON c.id = s.customer_id",
      `WHERE coalesce(nullIf(JSONExtractString(s.metadata, '${customerKey}'), ''), JSONExtractString(c.metadata, '${customerKey}')) != ''`,
    ].join("\n"),
  },
  {
    name: "peal_product_to_revenue_funnel",
    description:
      "Correlates workspace publishing activity and PostHog events with Stripe paid revenue and subscription status.",
    query: [
      "SELECT",
      "  e.properties.billing_account_id AS billing_account_id,",
      "  e.properties.workspace_id AS workspace_id,",
      "  countIf(e.event = 'social_account_connected') AS accounts_connected,",
      "  countIf(e.event = 'post_published') AS posts_published,",
      "  countIf(e.event = 'post_publish_failed') AS posts_failed,",
      "  countIf(e.event = 'billing_limit_reached') AS limit_hits,",
      "  sumIf(toInt64OrZero(toString(e.properties.amount_cents)), e.event = 'billing_invoice_paid') AS event_revenue_cents",
      "FROM events e",
      "WHERE e.properties.billing_account_id IS NOT NULL",
      "GROUP BY billing_account_id, workspace_id",
    ].join("\n"),
  },
  {
    name: "peal_stripe_posthog_reconciliation",
    description:
      "Detects any minor-unit revenue drift between Stripe warehouse invoices and PostHog billing_invoice_paid events.",
    query: [
      "SELECT",
      "  coalesce(s.billing_account_id, p.billing_account_id) AS billing_account_id,",
      "  coalesce(s.gross_paid_cents, 0) AS stripe_paid_cents,",
      "  coalesce(p.event_paid_cents, 0) AS posthog_paid_cents,",
      "  coalesce(s.gross_paid_cents, 0) - coalesce(p.event_paid_cents, 0) AS drift_cents",
      "FROM peal_billing_account_revenue s",
      "FULL OUTER JOIN (",
      "  SELECT",
      "    properties.billing_account_id AS billing_account_id,",
      "    sum(toInt64OrZero(toString(properties.amount_cents))) AS event_paid_cents",
      "  FROM events",
      "  WHERE event = 'billing_invoice_paid'",
      "  GROUP BY billing_account_id",
      ") p ON p.billing_account_id = s.billing_account_id",
      "WHERE drift_cents != 0",
    ].join("\n"),
  },
];

/** Forbidden PII column identifiers that must NEVER appear in any HogQL view query. */
export const forbiddenHogQlIdentifiers: ReadonlyArray<string> = [
  "email",
  ".name",
  "billing_address",
  "address_line",
  "phone",
  "card_number",
  "ip_address",
];

/** One Stripe customer record summary for reconciliation. */
export interface StripeCustomerRecord {
  readonly stripeCustomerId: string;
  readonly pealCustomerId: string | null;
}

/** One paid invoice summary (minor currency units). */
export interface PaidInvoiceRecord {
  readonly invoiceId: string;
  readonly billingAccountId: string;
  readonly amountCents: number;
  readonly currency: string;
}

/** One active subscription summary. */
export interface ActiveSubscriptionRecord {
  readonly subscriptionId: string;
  readonly billingAccountId: string;
  readonly status: string;
}

/** One metered usage total summary (e.g., account-days). */
export interface MeterUsageRecord {
  readonly billingAccountId: string;
  readonly meter: string;
  readonly totalValue: number;
}

export interface ReconciliationInput {
  readonly stripeCustomers: ReadonlyArray<StripeCustomerRecord>;
  readonly posthogBillingAccountIds: ReadonlyArray<string>;
  readonly stripePaidInvoices: ReadonlyArray<PaidInvoiceRecord>;
  readonly posthogPaidInvoices: ReadonlyArray<PaidInvoiceRecord>;
  readonly stripeActiveSubscriptions: ReadonlyArray<ActiveSubscriptionRecord>;
  readonly domainActiveSubscriptions: ReadonlyArray<ActiveSubscriptionRecord>;
  readonly stripeMeterUsage: ReadonlyArray<MeterUsageRecord>;
  readonly posthogMeterUsage: ReadonlyArray<MeterUsageRecord>;
}

export interface ReconciliationReport {
  readonly ok: boolean;
  readonly stripeRevenueCents: number;
  readonly posthogRevenueCents: number;
  readonly revenueDriftCents: number;
  readonly missingPosthogInvoiceIds: ReadonlyArray<string>;
  readonly extraPosthogInvoiceIds: ReadonlyArray<string>;
  readonly subscriptionDriftCount: number;
  readonly meterDriftTotal: number;
  readonly orphanedStripeCustomers: ReadonlyArray<string>;
  readonly orphanedBillingAccounts: ReadonlyArray<string>;
}

/**
 * Reconciles Stripe authoritative revenue, active subscriptions, and metered
 * usage against PostHog events/warehouse and Peal's Billing domain standing.
 * Enforces strict 0% drift tolerance (`ok === true` iff every drift and orphan
 * count is zero).
 */
export const reconcileBillingRevenue = (input: ReconciliationInput): ReconciliationReport => {
  const stripeByInvoice = new Map(input.stripePaidInvoices.map((i) => [i.invoiceId, i]));
  const posthogByInvoice = new Map(input.posthogPaidInvoices.map((i) => [i.invoiceId, i]));

  const stripeRevenueCents = input.stripePaidInvoices.reduce((s, i) => s + i.amountCents, 0);
  const posthogRevenueCents = input.posthogPaidInvoices.reduce((s, i) => s + i.amountCents, 0);
  const revenueDriftCents = stripeRevenueCents - posthogRevenueCents;

  const missingPosthogInvoiceIds = input.stripePaidInvoices
    .filter((i) => !posthogByInvoice.has(i.invoiceId))
    .map((i) => i.invoiceId);

  const extraPosthogInvoiceIds = input.posthogPaidInvoices
    .filter((i) => !stripeByInvoice.has(i.invoiceId))
    .map((i) => i.invoiceId);

  const stripeSubs = new Set(input.stripeActiveSubscriptions.map((s) => s.subscriptionId));
  const domainSubs = new Set(input.domainActiveSubscriptions.map((s) => s.subscriptionId));
  let subscriptionDriftCount = 0;
  for (const id of stripeSubs) if (!domainSubs.has(id)) subscriptionDriftCount += 1;
  for (const id of domainSubs) if (!stripeSubs.has(id)) subscriptionDriftCount += 1;

  const meterKey = (m: MeterUsageRecord) => `${m.billingAccountId}::${m.meter}`;
  const stripeMeters = new Map<string, number>();
  for (const m of input.stripeMeterUsage) {
    stripeMeters.set(meterKey(m), (stripeMeters.get(meterKey(m)) ?? 0) + m.totalValue);
  }
  const posthogMeters = new Map<string, number>();
  for (const m of input.posthogMeterUsage) {
    posthogMeters.set(meterKey(m), (posthogMeters.get(meterKey(m)) ?? 0) + m.totalValue);
  }
  const allMeterKeys = new Set([...stripeMeters.keys(), ...posthogMeters.keys()]);
  let meterDriftTotal = 0;
  for (const key of allMeterKeys) {
    meterDriftTotal += Math.abs((stripeMeters.get(key) ?? 0) - (posthogMeters.get(key) ?? 0));
  }

  const orphanedStripeCustomers = input.stripeCustomers
    .filter((c) => c.pealCustomerId === null || c.pealCustomerId.trim() === "")
    .map((c) => c.stripeCustomerId);

  const linkedBillingAccounts = new Set(
    input.stripeCustomers.flatMap((c) =>
      c.pealCustomerId === null || c.pealCustomerId.trim() === "" ? [] : [c.pealCustomerId],
    ),
  );
  const orphanedBillingAccounts = input.posthogBillingAccountIds.filter(
    (id) => !linkedBillingAccounts.has(id),
  );

  const ok =
    revenueDriftCents === 0 &&
    missingPosthogInvoiceIds.length === 0 &&
    extraPosthogInvoiceIds.length === 0 &&
    subscriptionDriftCount === 0 &&
    meterDriftTotal === 0 &&
    orphanedStripeCustomers.length === 0 &&
    orphanedBillingAccounts.length === 0;

  return {
    ok,
    stripeRevenueCents,
    posthogRevenueCents,
    revenueDriftCents,
    missingPosthogInvoiceIds,
    extraPosthogInvoiceIds,
    subscriptionDriftCount,
    meterDriftTotal,
    orphanedStripeCustomers,
    orphanedBillingAccounts,
  };
};
