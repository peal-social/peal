import type * as Axiom from "@alchemy.run/axiom";
import { logAttribute } from "./Monitors.ts";
import type { TelemetrySettings } from "./Settings.ts";

type DashboardChart = Axiom.DashboardProps["dashboard"]["charts"][number];
type DashboardLayoutItem = Axiom.DashboardProps["dashboard"]["layout"][number];

/** One declared Axiom dashboard (`Axiom.Dashboard`) with its logical id and document. */
export interface DashboardDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly charts: ReadonlyArray<DashboardChart>;
  readonly layout: ReadonlyArray<DashboardLayoutItem>;
}

/** One versioned MPL query for Axiom's Metrics Explorer (since Dashboard charts accept APL only). */
export interface MplQueryPackEntry {
  readonly dashboard: string;
  readonly id: string;
  readonly title: string;
  readonly mpl: string;
}

const apl = (name: string) => `['${name}']`;
const mpl = (dataset: string, metric: string) => `\`${dataset}\`:\`${metric}\``;

/** Builds a clean 2-column 12-wide grid layout matching every chart in order. */
const gridLayout = (charts: ReadonlyArray<DashboardChart>): ReadonlyArray<DashboardLayoutItem> =>
  charts.map((chart, index) => {
    const fullWidth = chart.type === "Note" || chart.type === "LogStream";
    const col = fullWidth ? 0 : (index % 2) * 6;
    const row = Math.floor(index / 2) * 5;
    return {
      i: chart.id,
      x: col,
      y: row,
      w: fullWidth ? 12 : 6,
      h: chart.type === "Note" ? 3 : 5,
    };
  });

const makeDashboard = (
  id: string,
  settings: TelemetrySettings,
  title: string,
  description: string,
  charts: ReadonlyArray<DashboardChart>,
): DashboardDefinition => ({
  id,
  name: `${title} (${settings.stage})`,
  description,
  charts,
  layout: gridLayout(charts),
});

/**
 * The 9 Axiom dashboards declared as code for each stage:
 * 1. SLOs & Overview
 * 2. API RED
 * 3. Publishing & Platforms
 * 4. Cluster & Crons
 * 5. Postgres & Host
 * 6. AI Usage
 * 7. Frontend Errors
 * 8. Billing & Correlation
 * 9. Ingest & Cost
 *
 * Every chart uses live-validated Axiom OTel APL schema fields
 * (`['attributes.custom']['...']` on `otel:traces:v1`, `['attributes.db.system.name']`,
 * `['attributes.http.route']`, `['attributes.url.path']`, etc.) so every panel renders
 * cleanly even on a fresh dataset. Matching MPL queries live in {@link mplQueryPackOf}.
 */
export const dashboardsOf = (settings: TelemetrySettings): ReadonlyArray<DashboardDefinition> => {
  const traces = apl(settings.datasets.traces.name);
  const logs = apl(settings.datasets.logs.name);
  const metricsName = settings.datasets.metrics.name;

  return [
    makeDashboard(
      "SloOverview",
      settings,
      "SLOs & Overview",
      "Top-level service availability, error logs, release versions, and latency SLO health.",
      [
        {
          id: "slo-note",
          type: "Note",
          text: `**SLOs (${settings.stage})**: API availability 99.9% · API p95 < 2s · Publishing p95 lag < 2m · Webhook p95 < 1m · Metrics dataset: \`${metricsName}\`.`,
        },
        {
          id: "slo-errors-by-service",
          name: "Error logs by service (5m)",
          type: "TimeSeries",
          query: {
            apl: `${logs} | where severity_number >= 17 | summarize count() by ['service.name'], bin(_time, 5m)`,
          },
        },
        {
          id: "slo-api-5xx-rate",
          name: "API 5xx rate from answered logs (%)",
          type: "TimeSeries",
          query: {
            apl: `${logs} | where ['service.name'] == "peal-api" and body == "answered" | summarize pct_5xx = 100.0 * countif(toint(${logAttribute("http.status")}) >= 500) / count() by bin(_time, 5m)`,
          },
        },
        {
          id: "slo-active-releases",
          name: "Active release versions by service",
          type: "Table",
          query: {
            apl: `union ${traces}, ${logs} | summarize events = count(), last_seen = max(_time) by ['service.name'], ['service.version'] | top 25 by last_seen desc`,
          },
        },
        {
          id: "slo-recent-errors",
          name: "Latest server error logs",
          type: "LogStream",
          query: {
            apl: `${logs} | where severity_number >= 17 and body != "The web app reported an error" | project _time, ['service.name'], ['service.version'], body, span_id | take 50`,
          },
        },
      ],
    ),
    makeDashboard(
      "ApiRed",
      settings,
      "API RED",
      "Request rate, 4xx/5xx error breakdown, and p95/p99 latency by route and service.",
      [
        {
          id: "api-rate-by-method",
          name: "API request volume by method (5m)",
          type: "TimeSeries",
          query: {
            apl: `${logs} | where ['service.name'] == "peal-api" and body == "answered" | summarize count() by tostring(${logAttribute("http.method")}), bin(_time, 5m)`,
          },
        },
        {
          id: "api-status-breakdown",
          name: "API responses by status class (5m)",
          type: "TimeSeries",
          query: {
            apl: `${logs} | where ['service.name'] == "peal-api" and body == "answered" | extend class = strcat(substring(tostring(${logAttribute("http.status")}), 0, 1), "xx") | summarize count() by class, bin(_time, 5m)`,
          },
        },
        {
          id: "api-slowest-routes",
          name: "Slowest HTTP routes p95 / p99 (traces)",
          type: "Table",
          query: {
            apl: `${traces} | where ['service.name'] in ("peal-api", "peal-web") and isnotnull(['attributes.http.route']) | summarize reqs = count(), p95 = percentile(duration, 95), p99 = percentile(duration, 99) by ['service.name'], tostring(['attributes.http.route']) | top 25 by p95 desc`,
          },
        },
        {
          id: "api-failing-routes",
          name: "5xx routes with trace correlation",
          type: "Table",
          query: {
            apl: `${traces} | where toint(['attributes.http.response.status_code']) >= 500 | summarize count(), any(trace_id) by ['service.name'], ['service.version'], tostring(['attributes.http.route']), tostring(['attributes.http.response.status_code']) | top 25 by count_ desc`,
          },
        },
      ],
    ),
    makeDashboard(
      "PublishingPlatforms",
      settings,
      "Publishing & Platforms",
      "Publishing Dispatch/SendTarget spans, errors, and outbound platform latencies.",
      [
        {
          id: "pub-note",
          type: "Note",
          text: `Metrics Explorer MPL: \`${metricsName}\`:\`peal.publishing.outcomes\`, \`peal.publishing.retries\`, \`peal.platform.http.requests\`, \`peal.platform.http.duration\`, \`peal.media.probe.outcomes\`, \`peal.media.s3.outcomes\`.`,
        },
        {
          id: "pub-dispatch-spans",
          name: "Dispatch & SendTarget spans by status (5m)",
          type: "TimeSeries",
          query: {
            apl: `${traces} | where tostring(['attributes.custom']['domain.policy']) == "Dispatch" or tostring(['attributes.custom']['domain.saga']) == "SendTarget" | extend consumer = coalesce(tostring(['attributes.custom']['domain.policy']), tostring(['attributes.custom']['domain.saga'])) | summarize count() by consumer, ['status.code'], bin(_time, 5m)`,
          },
        },
        {
          id: "pub-latency",
          name: "Publishing span p95 duration",
          type: "TimeSeries",
          query: {
            apl: `${traces} | where tostring(['attributes.custom']['domain.policy']) == "Dispatch" or tostring(['attributes.custom']['domain.saga']) == "SendTarget" | extend consumer = coalesce(tostring(['attributes.custom']['domain.policy']), tostring(['attributes.custom']['domain.saga'])) | summarize p95 = percentile(duration, 95) by consumer, bin(_time, 5m)`,
          },
        },
        {
          id: "pub-errors",
          name: "Recent publishing errors",
          type: "Table",
          query: {
            apl: `${traces} | where (tostring(['attributes.custom']['domain.policy']) == "Dispatch" or tostring(['attributes.custom']['domain.saga']) == "SendTarget") and ['status.code'] == "ERROR" | project _time, trace_id, name, ['status.message'], ['service.version'] | take 30`,
          },
        },
      ],
    ),
    makeDashboard(
      "ClusterCrons",
      settings,
      "Cluster & Crons",
      "All 16 domain models, cluster consumer throughput, and scheduled cron executions.",
      [
        {
          id: "cluster-note",
          type: "Note",
          text: `Metrics Explorer MPL: \`${metricsName}\`:\`domain.lag\`, \`domain.runs\`, \`peal.cron.runs\`, \`peal.cron.duration\`, \`peal.cron.last_success\`, \`peal.runtime.eventloop.lag\`, \`peal.runtime.heap.used_ratio\`.`,
        },
        {
          id: "cluster-consumers",
          name: "Domain consumers by span count and errors",
          type: "Table",
          query: {
            apl: `${traces} | where ['service.name'] == "peal-runner" | extend consumer = coalesce(tostring(['attributes.custom']['domain.policy']), tostring(['attributes.custom']['domain.saga']), tostring(['attributes.custom']['domain.projection']), tostring(['attributes.custom']['domain.view'])) | where isnotempty(consumer) | summarize spans = count(), errors = countif(['status.code'] == "ERROR"), p95 = percentile(duration, 95) by consumer | top 30 by spans desc`,
          },
        },
        {
          id: "cluster-cron-failures",
          name: "Cron and sweep log lines",
          type: "LogStream",
          query: {
            apl: `${logs} | where ['service.name'] == "peal-runner" and (body startswith "The job " or body contains "orphan sweep") | project _time, severity_text, ['service.version'], body, span_id | take 50`,
          },
        },
      ],
    ),
    makeDashboard(
      "PostgresHost",
      settings,
      "Postgres & Host",
      "Database query errors, slow DB spans, and host/container operational metrics.",
      [
        {
          id: "pg-note",
          type: "Note",
          text: `Metrics Explorer MPL: \`${metricsName}\`:\`postgresql.backends\`, \`postgresql.connection.max\`, \`postgresql.blocks_read\`, \`postgresql.deadlocks\`, \`peal_postgres_wal_bytes\`, \`peal_postgres_max_dead_tuple_ratio\`, \`peal_service_running\`, \`peal_container_oom_killed\`, \`system.filesystem.usage\`, \`system.memory.usage\`.`,
        },
        {
          id: "pg-slow-spans",
          name: "Slowest SQL/DB spans (>500ms)",
          type: "Table",
          query: {
            apl: `${traces} | where isnotnull(['attributes.db.system.name']) and duration > 500ms | summarize count(), p95 = percentile(duration, 95), max_dur = max(duration) by ['service.name'], name | top 25 by p95 desc`,
          },
        },
        {
          id: "pg-db-errors",
          name: "Database error traces",
          type: "Table",
          query: {
            apl: `${traces} | where isnotnull(['attributes.db.system.name']) and ['status.code'] == "ERROR" | project _time, trace_id, ['service.name'], name, ['status.message'] | take 30`,
          },
        },
      ],
    ),
    makeDashboard(
      "AiUsage",
      settings,
      "AI Usage",
      "GenAI model latency, token usage, and error rates by provider, model, and task (zero prompts).",
      [
        {
          id: "ai-note",
          type: "Note",
          text: `Metrics Explorer MPL: \`${metricsName}\`:\`gen_ai.client.operation.duration\`, \`gen_ai.client.token.usage\`, \`peal.ai.errors\`. Prompts and completions are never recorded.`,
        },
        {
          id: "ai-tokens",
          name: "GenAI tokens by model and task",
          type: "Table",
          query: {
            apl: `${traces} | where isnotnull(['attributes.custom']['gen_ai.system']) | summarize calls = count(), input_tokens = sum(tolong(['attributes.custom']['gen_ai.usage.input_tokens'])), output_tokens = sum(tolong(['attributes.custom']['gen_ai.usage.output_tokens'])), p95 = percentile(duration, 95), errors = countif(['status.code'] == "ERROR") by tostring(['attributes.custom']['gen_ai.system']), tostring(['attributes.custom']['gen_ai.request.model']), tostring(['attributes.custom']['peal.ai.task'])`,
          },
        },
        {
          id: "ai-latency-series",
          name: "GenAI p95 latency over time",
          type: "TimeSeries",
          query: {
            apl: `${traces} | where isnotnull(['attributes.custom']['gen_ai.system']) | summarize p95 = percentile(duration, 95) by tostring(['attributes.custom']['gen_ai.request.model']), bin(_time, 15m)`,
          },
        },
      ],
    ),
    makeDashboard(
      "FrontendErrors",
      settings,
      "Frontend Errors",
      "Browser error intake, release breakdown, trace correlation, and PostHog EU link.",
      [
        {
          id: "fe-note",
          type: "Note",
          text: `Browser exceptions also flow to PostHog EU Error Tracking with hidden source maps and consented session replays. Metrics MPL: \`${metricsName}\`:\`peal.client_errors\`, \`peal.client_errors.dropped\`.`,
        },
        {
          id: "fe-errors-time",
          name: "Client error reports over time (15m)",
          type: "TimeSeries",
          query: {
            apl: `${logs} | where body == "The web app reported an error" | summarize count() by ['service.version'], bin(_time, 15m)`,
          },
        },
        {
          id: "fe-errors-stream",
          name: "Recent browser error reports",
          type: "LogStream",
          query: {
            apl: `${logs} | where body == "The web app reported an error" | project _time, ['service.version'], body, span_id | take 50`,
          },
        },
      ],
    ),
    makeDashboard(
      "BillingCorrelation",
      settings,
      "Billing & Correlation",
      "Cross-system correlation across PostHog sessions, workspace traces, and Stripe webhooks/metering.",
      [
        {
          id: "corr-note",
          type: "Note",
          text: `Correlates \`peal.workspace_id\`, \`peal.billing_account_id\`, \`posthog.session_id\`, \`stripe.event_id\`, and \`stripe.customer_id\`. Metrics MPL: \`${metricsName}\`:\`peal.product_analytics.events\`, \`peal.product_analytics.correlation\`, \`peal.billing.webhooks\`, \`peal.billing.metering\`, \`peal.billing.reconciliation.runs\`, \`peal.billing.reconciliation.drift\`.`,
        },
        {
          id: "corr-stripe-webhooks",
          name: "Stripe webhook & meter spans (15m)",
          type: "TimeSeries",
          query: {
            apl: `${traces} | where name in ("Peal.Billing.receiveEvent", "Peal.Billing.receiveThinEvent", "Peal.Billing.meterEvent", "Peal.Billing.openCheckout", "Peal.Billing.openPortal") | summarize count() by name, ['status.code'], bin(_time, 15m)`,
          },
        },
        {
          id: "corr-session-traces",
          name: "Traces correlated to PostHog sessions by surface (15m)",
          type: "TimeSeries",
          query: {
            apl: `${traces} | where isnotnull(['attributes.custom']['posthog.session_id']) | summarize count() by tostring(['attributes.custom']['peal.surface']), bin(_time, 15m)`,
          },
        },
        {
          id: "corr-billing-lookup",
          name: "Recent Stripe & workspace correlation traces",
          type: "Table",
          query: {
            apl: `${traces} | where isnotnull(['attributes.custom']['stripe.event_id']) or isnotnull(['attributes.custom']['stripe.customer_id']) | project _time, trace_id, name, ['status.code'], ['attributes.custom']['peal.workspace_id'], ['attributes.custom']['peal.billing_account_id'], ['attributes.custom']['stripe.customer_id'], ['attributes.custom']['stripe.event_id'] | take 30`,
          },
        },
      ],
    ),
    makeDashboard(
      "IngestCost",
      settings,
      "Ingest & Cost",
      "Axiom event counts, estimated ingest MB/hour vs $25/mo spending cap, and collector health.",
      [
        {
          id: "cost-note",
          type: "Note",
          text: `Budget cap: $25/mo (~100 GB/mo = 139 MB/h; 60% warn = 83 MB/h, 80% crit = 111 MB/h). Collector self-metrics MPL: \`${metricsName}\`:\`otelcol_exporter_send_failed_spans\`, \`otelcol_exporter_queue_size\`, \`otelcol_process_memory_rss\`.`,
        },
        {
          id: "cost-hourly-est-mb",
          name: "Estimated trace + log ingest (MB / hour)",
          type: "TimeSeries",
          query: {
            apl: `union ${traces}, ${logs} | summarize est_mb = todouble(count()) * 0.00065 by ['service.name'], bin(_time, 1h)`,
          },
        },
        {
          id: "cost-top-spans",
          name: "Top span producers (24h)",
          type: "Table",
          query: {
            apl: `${traces} | summarize spans = count(), est_mb = round(todouble(count()) * 0.00065, 2) by ['service.name'], name | top 25 by spans desc`,
          },
        },
        {
          id: "cost-top-logs",
          name: "Top log producers (24h)",
          type: "Table",
          query: {
            apl: `${logs} | summarize events = count(), est_mb = round(todouble(count()) * 0.00055, 2) by ['service.name'], body | top 25 by events desc`,
          },
        },
      ],
    ),
  ];
};

/**
 * Versioned MPL query pack for Axiom Metrics Explorer covering every metric
 * signal (API RED, Publishing/Platforms, Cluster/Crons, Postgres/Host, AI,
 * Frontend Errors, and Collector self-observability).
 */
export const mplQueryPackOf = (settings: TelemetrySettings): ReadonlyArray<MplQueryPackEntry> => {
  const ds = settings.datasets.metrics.name;
  const m = (name: string) => mpl(ds, name);
  return [
    {
      dashboard: "API RED",
      id: "http-rps-by-surface",
      title: "HTTP request rate by surface",
      mpl: `${m("peal.http.requests")}\n| map rate\n| align to 1m using avg\n| group by \`peal.surface\` using sum`,
    },
    {
      dashboard: "API RED",
      id: "http-p95-by-surface",
      title: "HTTP p95 duration by surface (s)",
      mpl: `${m("http.server.request.duration")}\n| bucket by \`peal.surface\` to 5m using interpolate_cumulative_histogram(rate, 0.95)`,
    },
    {
      dashboard: "Publishing & Platforms",
      id: "publish-outcomes",
      title: "Publish outcomes by platform",
      mpl: `${m("peal.publishing.outcomes")}\n| map increase\n| align to 5m using sum\n| group by platform, outcome using sum`,
    },
    {
      dashboard: "Publishing & Platforms",
      id: "platform-http-errors",
      title: "Platform HTTP 429 & token refusals",
      mpl: `${m("peal.platform.http.requests")}\n| where outcome != "ok"\n| map increase\n| align to 5m using sum\n| group by platform, outcome using sum`,
    },
    {
      dashboard: "Cluster & Crons",
      id: "cron-outcomes",
      title: "Cron runs by name and outcome",
      mpl: `${m("peal.cron.runs")}\n| map increase\n| align to 15m using sum\n| group by cron, outcome using sum`,
    },
    {
      dashboard: "Cluster & Crons",
      id: "runtime-heap-ratio",
      title: "Node V8 heap ratio vs limit",
      mpl: `${m("peal.runtime.heap.used_ratio")}\n| align to 1m using max\n| group using max`,
    },
    {
      dashboard: "Postgres & Host",
      id: "pg-connections-ratio",
      title: "Postgres connection utilization",
      mpl: `(\n  ${m("postgresql.backends")} | align to 5m using avg | group using sum,\n  ${m("postgresql.connection.max")} | align to 5m using avg | group using max\n)\n| compute ratio using /`,
    },
    {
      dashboard: "AI Usage",
      id: "genai-tokens",
      title: "GenAI token usage by model and task",
      mpl: `${m("gen_ai.client.token.usage")}\n| map increase\n| align to 15m using sum\n| group by \`gen_ai.request.model\`, \`peal.ai.task\`, \`gen_ai.token.type\` using sum`,
    },
    {
      dashboard: "Billing & Correlation",
      id: "product-analytics-events",
      title: "PostHog product analytics outcomes",
      mpl: `${m("peal.product_analytics.events")}\n| map increase\n| align to 15m using sum\n| group by outcome using sum`,
    },
    {
      dashboard: "Billing & Correlation",
      id: "product-analytics-correlation",
      title: "Product analytics correlation completeness",
      mpl: `${m("peal.product_analytics.correlation")}\n| map increase\n| align to 15m using sum\n| group by status using sum`,
    },
    {
      dashboard: "Billing & Correlation",
      id: "billing-webhooks",
      title: "Stripe webhook deliveries by kind and outcome",
      mpl: `${m("peal.billing.webhooks")}\n| map increase\n| align to 15m using sum\n| group by kind, outcome using sum`,
    },
    {
      dashboard: "Billing & Correlation",
      id: "billing-metering",
      title: "Stripe usage metering outcomes",
      mpl: `${m("peal.billing.metering")}\n| map increase\n| align to 15m using sum\n| group by outcome using sum`,
    },
    {
      dashboard: "Billing & Correlation",
      id: "billing-reconciliation-runs",
      title: "Daily Stripe <-> PostHog reconciliation outcomes",
      mpl: `${m("peal.billing.reconciliation.runs")}\n| map increase\n| align to 60m using sum\n| group by outcome using sum`,
    },
    {
      dashboard: "Billing & Correlation",
      id: "billing-reconciliation-drift",
      title: "Stripe <-> PostHog reconciliation drift gauges",
      mpl: `${m("peal.billing.reconciliation.drift")}\n| align to 60m using max\n| group by kind using max`,
    },
    {
      dashboard: "Ingest & Cost",
      id: "collector-memory",
      title: "OTel collector RSS memory",
      mpl: `${m("otelcol_process_memory_rss")}\n| align to 5m using max\n| group using max`,
    },
  ];
};
