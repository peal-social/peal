import type * as Cohorts from "@distilled.cloud/posthog/cohorts";
import * as Effect from "effect/Effect";
import { Cohort } from "./Cohort.ts";
import { Dashboard } from "./Dashboard.ts";
import { Insight } from "./Insight.ts";
import { type ManagedSettings, ProjectSettings } from "./ProjectSettings.ts";
import { WarehouseView } from "./WarehouseView.ts";

export type PealPostHogStage = "sandbox" | "production";

export interface PealPostHogBlueprintConfig {
  readonly stage: PealPostHogStage;
  readonly organizationId: string;
  readonly projectId: number;
  /** Whether the Stripe Data Warehouse source is connected in this PostHog project. */
  readonly includeStripeWarehouseViews?: boolean;
}

export interface PealHogQlInsightSpec {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly display: string;
  readonly hogql: string;
}

export interface PealDashboardSpec {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly pinned: boolean;
  readonly tags: ReadonlyArray<string>;
  readonly insights: ReadonlyArray<PealHogQlInsightSpec>;
}

export interface PealWarehouseViewSpec {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly query: string;
}

/**
 * Privacy-first PostHog EU project settings for Peal.
 * Enforces IP anonymization, cookieless server hash mode, no autocapture/heatmaps,
 * no console/network recording, and 30-day session replay retention matching the privacy policy.
 */
export const pealProjectPrivacySettings = (stage: PealPostHogStage): ManagedSettings => ({
  anonymize_ips: true,
  cookieless_server_hash_mode: 2,
  autocapture_opt_out: true,
  autocapture_web_vitals_opt_in: false,
  heatmaps_opt_in: false,
  capture_console_log_opt_in: false,
  capture_performance_opt_in: false,
  session_recording_opt_in: true,
  session_recording_sample_rate: stage === "production" ? "0.25" : "1.00",
  session_recording_minimum_duration_milliseconds: 10_000,
  session_recording_retention_period: "30d",
  // Must stay empty: peal-web's first-party `/pulse` relay strips Origin/Referer,
  // so setting authorized recording domains causes PostHog to reject every replay.
  recording_domains: [],
});

export interface PealCohortSpec {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly filters: Cohorts.CohortFilters;
}

/** Canonical internal/excluded traffic filter cohort (non-PII property based). */
export const pealInternalCohortSpec: PealCohortSpec = {
  id: "InternalTraffic",
  name: "Peal Internal & Synthetic Traffic",
  description:
    "Excludes internal service traffic, synthetic probes, and non-production test environments from customer KPIs.",
  filters: {
    properties: {
      type: "OR",
      values: [
        {
          type: "person",
          key: "peal_internal",
          operator: "exact",
          value: ["true"],
        },
      ],
    },
  },
};

/**
 * Canonical non-PII PostHog Data Warehouse saved views joining Stripe warehouse
 * tables (`stripe_customer`, `stripe_subscription`, `stripe_invoice`) to Peal
 * `billing_account` / `workspace` events via `metadata.peal_customer`.
 */
export const pealWarehouseViewSpecs: ReadonlyArray<PealWarehouseViewSpec> = [
  {
    id: "BillingAccountRevenue",
    name: "peal_billing_account_revenue",
    description:
      "Paid Stripe invoices grouped by Peal billing_account_id and billing month in minor units (zero PII).",
    query: [
      "SELECT",
      "  JSONExtractString(c.metadata, 'peal_customer') AS billing_account_id,",
      "  c.id AS stripe_customer_id,",
      "  toStartOfMonth(i.created_at) AS billing_month,",
      "  lower(i.currency) AS currency,",
      "  countIf(i.status = 'paid') AS paid_invoices,",
      "  sumIf(i.amount_paid, i.status = 'paid') AS gross_paid_cents,",
      "  sumIf(coalesce(i.tax, 0), i.status = 'paid') AS tax_cents",
      "FROM stripe_invoice i",
      "INNER JOIN stripe_customer c ON c.id = i.customer_id",
      "WHERE JSONExtractString(c.metadata, 'peal_customer') != ''",
      "GROUP BY billing_account_id, stripe_customer_id, billing_month, currency",
    ].join("\n"),
  },
  {
    id: "SubscriptionStanding",
    name: "peal_subscription_standing",
    description:
      "Stripe subscription standing keyed by Peal billing_account_id and stripe_subscription_id (zero PII).",
    query: [
      "SELECT",
      "  coalesce(nullIf(JSONExtractString(s.metadata, 'peal_customer'), ''), JSONExtractString(c.metadata, 'peal_customer')) AS billing_account_id,",
      "  s.customer_id AS stripe_customer_id,",
      "  s.id AS stripe_subscription_id,",
      "  s.status AS subscription_status,",
      "  s.current_period_start,",
      "  s.current_period_end,",
      "  s.canceled_at",
      "FROM stripe_subscription s",
      "LEFT JOIN stripe_customer c ON c.id = s.customer_id",
      "WHERE coalesce(nullIf(JSONExtractString(s.metadata, 'peal_customer'), ''), JSONExtractString(c.metadata, 'peal_customer')) != ''",
    ].join("\n"),
  },
  {
    id: "ProductToRevenueFunnel",
    name: "peal_product_to_revenue_funnel",
    description:
      "Correlates workspace publishing activity and limit hits with paid invoice totals.",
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
    id: "StripePostHogReconciliation",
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

/**
 * The 4 core PostHog observability & product intelligence dashboards declared as code:
 * 1. Acquisition & Activation
 * 2. Product Retention & Surface Adoption
 * 3. Revenue & Unit Economics
 * 4. Reliability & Customer Impact
 */
export const pealDashboardSpecs = (stage: PealPostHogStage): ReadonlyArray<PealDashboardSpec> => {
  const tag = `stage:${stage}`;
  return [
    {
      id: "AcquisitionActivation",
      name: `Acquisition & Activation (${stage})`,
      description:
        "End-to-end activation funnel from sign-up to workspace creation, social account connection, first published post, and first paid invoice.",
      pinned: true,
      tags: ["peal", "observability", "activation", tag],
      insights: [
        {
          id: "ActivationFunnelCounts",
          name: "Activation milestone counts (30d)",
          description:
            "Distinct users/workspaces reaching each canonical activation milestone over the last 30 days.",
          display: "ActionsTable",
          hogql: [
            "SELECT",
            "  event,",
            "  count() AS total_events,",
            "  uniqExact(distinct_id) AS unique_actors,",
            "  uniqExactIf(properties.workspace_id, properties.workspace_id IS NOT NULL) AS unique_workspaces",
            "FROM events",
            "WHERE timestamp >= now() - INTERVAL 30 DAY",
            "  AND event IN ('user_signed_up', 'workspace_created', 'social_account_connected', 'post_created', 'post_published', 'billing_checkout_opened', 'billing_invoice_paid')",
            "GROUP BY event",
            "ORDER BY unique_actors DESC",
          ].join("\n"),
        },
        {
          id: "SignupsBySurface",
          name: "Daily sign-ups & workspaces created (30d)",
          description: "Daily trend of user_signed_up and workspace_created events.",
          display: "ActionsLineGraph",
          hogql: [
            "SELECT",
            "  toDate(timestamp) AS day,",
            "  countIf(event = 'user_signed_up') AS signups,",
            "  countIf(event = 'workspace_created') AS workspaces_created",
            "FROM events",
            "WHERE timestamp >= now() - INTERVAL 30 DAY",
            "  AND event IN ('user_signed_up', 'workspace_created')",
            "GROUP BY day",
            "ORDER BY day ASC",
          ].join("\n"),
        },
      ],
    },
    {
      id: "RetentionSurfaceAdoption",
      name: `Product Retention & Surface Adoption (${stage})`,
      description:
        "Active workspaces across web, public API, CLI, MCP, and n8n surfaces broken down by domain and plan.",
      pinned: true,
      tags: ["peal", "observability", "retention", tag],
      insights: [
        {
          id: "SurfaceAdoptionMatrix",
          name: "Events & active workspaces by surface (30d)",
          description:
            "Compares adoption across web, public_api, cli, mcp, n8n, and webhook surfaces.",
          display: "ActionsTable",
          hogql: [
            "SELECT",
            "  coalesce(toString(properties.surface), 'unknown') AS surface,",
            "  count() AS total_events,",
            "  uniqExactIf(properties.workspace_id, properties.workspace_id IS NOT NULL) AS active_workspaces",
            "FROM events",
            "WHERE timestamp >= now() - INTERVAL 30 DAY",
            "  AND event NOT LIKE '$%'",
            "GROUP BY surface",
            "ORDER BY active_workspaces DESC",
          ].join("\n"),
        },
        {
          id: "DomainAdoptionBreakdown",
          name: "Domain feature usage by plan (30d)",
          description: "Active workspaces per domain and billing plan.",
          display: "ActionsTable",
          hogql: [
            "SELECT",
            "  coalesce(toString(properties.domain), 'other') AS domain,",
            "  coalesce(nullIf(toString(properties.plan), ''), nullIf(toString(workspace.properties.plan), ''), 'unknown') AS plan,",
            "  count() AS commands,",
            "  uniqExactIf(properties.workspace_id, properties.workspace_id IS NOT NULL) AS workspaces",
            "FROM events",
            "WHERE timestamp >= now() - INTERVAL 30 DAY",
            "  AND properties.domain IS NOT NULL",
            "GROUP BY domain, plan",
            "ORDER BY workspaces DESC",
          ].join("\n"),
        },
      ],
    },
    {
      id: "RevenueUnitEconomics",
      name: `Revenue & Unit Economics (${stage})`,
      description:
        "Correlated Stripe revenue, metered account-days, payment failures, refunds, and limit-to-paid conversion.",
      pinned: true,
      tags: ["peal", "observability", "revenue", tag],
      insights: [
        {
          id: "MonthlyPaidRevenue",
          name: "Monthly gross paid revenue & refunds (minor units)",
          description:
            "Sum of billing_invoice_paid and billing_refund_recorded amounts in minor currency units.",
          display: "ActionsTable",
          hogql: [
            "SELECT",
            "  toStartOfMonth(timestamp) AS month,",
            "  coalesce(toString(properties.currency), 'usd') AS currency,",
            "  sumIf(toInt64OrZero(toString(properties.amount_cents)), event = 'billing_invoice_paid') AS gross_paid_cents,",
            "  sumIf(toInt64OrZero(toString(properties.amount_cents)), event = 'billing_refund_recorded') AS refunded_cents,",
            "  countIf(event = 'billing_payment_failed') AS failed_payments",
            "FROM events",
            "WHERE event IN ('billing_invoice_paid', 'billing_refund_recorded', 'billing_payment_failed')",
            "GROUP BY month, currency",
            "ORDER BY month DESC",
          ].join("\n"),
        },
        {
          id: "LimitReachedToCheckout",
          name: "Billing limit hits vs checkout opens (30d)",
          description:
            "Workspaces hitting billing_limit_reached compared to checkout opens and paid conversions.",
          display: "ActionsTable",
          hogql: [
            "SELECT",
            "  event,",
            "  count() AS total,",
            "  uniqExactIf(properties.workspace_id, properties.workspace_id IS NOT NULL) AS workspaces",
            "FROM events",
            "WHERE timestamp >= now() - INTERVAL 30 DAY",
            "  AND event IN ('billing_limit_reached', 'billing_checkout_opened', 'billing_subscription_changed', 'billing_invoice_paid')",
            "GROUP BY event",
          ].join("\n"),
        },
      ],
    },
    {
      id: "ReliabilityCustomerImpact",
      name: `Reliability & Customer Impact (${stage})`,
      description:
        "Customer-visible publish failures, domain rejections, rate-limit hits, and browser errors linked by trace_id to Axiom.",
      pinned: true,
      tags: ["peal", "observability", "reliability", tag],
      insights: [
        {
          id: "PublishSuccessVsFailure",
          name: "Publish outcomes by platform (14d)",
          description: "Compares post_published vs post_publish_failed per platform.",
          display: "ActionsTable",
          hogql: [
            "SELECT",
            "  coalesce(toString(properties.platform), 'unknown') AS platform,",
            "  countIf(event = 'post_published') AS published,",
            "  countIf(event = 'post_publish_failed') AS failed,",
            "  uniqExactIf(properties.workspace_id, event = 'post_publish_failed') AS affected_workspaces",
            "FROM events",
            "WHERE timestamp >= now() - INTERVAL 14 DAY",
            "  AND event IN ('post_published', 'post_publish_failed')",
            "GROUP BY platform",
            "ORDER BY failed DESC",
          ].join("\n"),
        },
        {
          id: "RecentErrorsWithTraceId",
          name: "Customer errors & rejections with Axiom trace_id (7d)",
          description:
            "Lists recent client_error_reported, rate_limit_hit, and domain_command_rejected events with trace_id for <60s Axiom drill-down.",
          display: "ActionsTable",
          hogql: [
            "SELECT",
            "  timestamp,",
            "  event,",
            "  properties.workspace_id AS workspace_id,",
            "  properties.surface AS surface,",
            "  properties.reason AS reason,",
            "  properties.trace_id AS trace_id,",
            "  properties.$session_id AS session_id",
            "FROM events",
            "WHERE timestamp >= now() - INTERVAL 7 DAY",
            "  AND event IN ('client_error_reported', 'domain_command_rejected', 'rate_limit_hit', 'post_publish_failed')",
            "ORDER BY timestamp DESC",
            "LIMIT 100",
          ].join("\n"),
        },
      ],
    },
  ];
};

/**
 * Declares Peal's full PostHog EU observability setup for one stage
 * (`ProjectSettings`, internal `Cohort`, optional Stripe `WarehouseView`s,
 * and the 4 core `Dashboard`s + their HogQL `Insight`s).
 */
export const pealPostHogBlueprint = (config: PealPostHogBlueprintConfig) =>
  Effect.gen(function* () {
    const settings = yield* ProjectSettings(`ProjectSettings-${config.stage}`, {
      organizationId: config.organizationId,
      projectId: config.projectId,
      settings: pealProjectPrivacySettings(config.stage),
    });

    const internalCohort = yield* Cohort(`${pealInternalCohortSpec.id}-${config.stage}`, {
      projectId: config.projectId,
      name: pealInternalCohortSpec.name,
      description: pealInternalCohortSpec.description,
      filters: pealInternalCohortSpec.filters,
    });

    const views = [];
    if (config.includeStripeWarehouseViews === true) {
      for (const spec of pealWarehouseViewSpecs) {
        const view = yield* WarehouseView(`${spec.id}-${config.stage}`, {
          projectId: config.projectId,
          name: spec.name,
          description: spec.description,
          query: spec.query,
        });
        views.push({ name: view.name, id: view.id });
      }
    }

    const dashboards = [];
    for (const spec of pealDashboardSpecs(config.stage)) {
      const dashboard = yield* Dashboard(`${spec.id}-${config.stage}`, {
        projectId: config.projectId,
        name: spec.name,
        description: spec.description,
        pinned: spec.pinned,
        tags: spec.tags,
      });
      const insightIds = [];
      for (const insightSpec of spec.insights) {
        const insight = yield* Insight(`${spec.id}-${insightSpec.id}-${config.stage}`, {
          projectId: config.projectId,
          name: insightSpec.name,
          description: insightSpec.description,
          hogql: insightSpec.hogql,
          display: insightSpec.display,
          dashboards: [dashboard.id],
          tags: spec.tags,
        });
        insightIds.push(insight.id);
      }
      dashboards.push({ id: dashboard.id, name: dashboard.name, insightIds });
    }

    return {
      settings,
      internalCohort,
      views,
      dashboards,
    };
  });
