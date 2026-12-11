import type { TelemetrySettings } from "./Settings.ts";

/**
 * A log record's attribute (an annotation of Effect's log), as APL names it
 * in an OpenTelemetry logs dataset.
 */
export const logAttribute = (name: string) => `['attributes.${name}']`;

/** What a monitor reads: an APL query on events (logs, traces), or an MPL query on metrics. */
export type MonitorQuery = { readonly apl: string } | { readonly mpl: string };

/** One monitor, as Axiom's threshold monitor takes it. */
export interface MonitorSettings {
  /** The resource's logical id, kebab-case. */
  readonly id: string;
  readonly title: string;
  readonly severity: "critical" | "warning";
  /** Structured description: severity, summary, single owner action, and starting APL/MPL query. */
  readonly description: string;
  readonly query: MonitorQuery;
  readonly operator: "Below" | "BelowOrEqual" | "AboveOrEqual" | "Above";
  readonly threshold: number;
  readonly intervalMinutes: number;
  readonly rangeMinutes: number;
  /** Runs out of the last `triggerFromNRuns` that must cross the threshold before it alerts. */
  readonly triggerAfterNPositiveResults: number;
  readonly triggerFromNRuns: number;
  readonly alertOnNoData: boolean;
  /**
   * Whether the alert also wakes the Claude Code routine, which reads the
   * datasets to investigate: a failure that leaves logs, spans or metrics
   * to read. Not silence, not capacity or hardware, and not the backups,
   * whose reasons are in the scheduler's own output, which Axiom never gets.
   */
  readonly wakesRoutine: boolean;
}

/** A dataset in APL, by its name. */
const apl = (name: string) => `['${name}']`;

/** A metric of a dataset in MPL. */
const mpl = (dataset: string, metric: string) => `\`${dataset}\`:\`${metric}\``;

/** Publishing's steps (`peal-domain-publishing`): the `Dispatch` policy and the `SendTarget` saga. */
export const publishingConsumers = ["Dispatch", "SendTarget"] as const;

/**
 * The crons that run once a day (`peal-server/Jobs`); every other cron
 * runs at least every hour (including `mediaOrphanSweep`). A new cron is
 * watched hourly unless it joins this list.
 */
export const dailyCrons = [
  "analyticsPurge",
  "adsPurge",
  "webhooksSettle",
  "billingReconciliation",
] as const;

/** Server-error HTTP status codes matched as string labels on `peal.http.requests`. */
export const serverErrorStatuses = [
  "500",
  "501",
  "502",
  "503",
  "504",
  "505",
  "507",
  "508",
  "511",
] as const;

const list = (values: ReadonlyArray<string>) =>
  `[${values.map((value) => `"${value}"`).join(", ")}]`;

/**
 * Formats a structured monitor description so both Slack/Telegram readers and
 * the production Claude Code routine (`Peal · Axiom alert`) reach release SHA,
 * route, domain command, trace_id, and failing dependency in one turn.
 */
const describeMonitor = (input: {
  readonly severity: "critical" | "warning";
  readonly summary: string;
  readonly action: string;
  readonly startQuery: string;
}): string => {
  const level = input.severity === "critical" ? "Critical" : "Warning";
  return `${level}. ${input.summary} Action: ${input.action} Query: ${input.startQuery}`;
};

/**
 * Whether a gauge that holds a time in seconds moved forward in the last
 * `hours`: its newest value now, minus its newest value `hours` ago, by
 * the tags kept. Zero or less means nothing finished in between.
 */
const advancedWithin = (source: string, filter: string, by: string, hours: number) =>
  [
    "(",
    `  ${source}`,
    ...(filter === "" ? [] : [`  | ${filter}`]),
    "  | align using max",
    `  | group ${by}using max,`,
    `  ${source}`,
    `  | offset -${hours}h`,
    ...(filter === "" ? [] : [`  | ${filter}`]),
    "  | align using max",
    `  | group ${by}using max`,
    ")",
    "| compute advanced using -",
  ].join("\n");

/** A host's gauge as a share: the states named over every state, at `/` for the filesystem. */
const share = (source: string, part: string, whole: string) =>
  [
    "(",
    `  ${source}`,
    `  | where ${part}`,
    "  | align to 5m using avg",
    "  | group using sum,",
    `  ${source}`,
    ...(whole === "" ? [] : [`  | where ${whole}`]),
    "  | align to 5m using avg",
    "  | group using sum",
    ")",
    "| compute share using /",
  ].join("\n");

/**
 * Ratio of HTTP 5xx requests over total requests on `peal.http.requests`
 * across API, web, blog, and docs surfaces (counted on metrics, never sampled spans).
 */
const httpErrorRate = (metricsDataset: string) =>
  [
    "(",
    `  ${mpl(metricsDataset, "peal.http.requests")}`,
    `  | where \`http.response.status_code\` in ${list(serverErrorStatuses)}`,
    "  | map increase",
    "  | align using sum",
    "  | group using sum,",
    `  ${mpl(metricsDataset, "peal.http.requests")}`,
    "  | map increase",
    "  | align using sum",
    "  | group using sum",
    ")",
    "| compute error_rate using /",
  ].join("\n");

/**
 * Every stage's monitors at Axiom.
 *
 * - SLOs & RED: 99.9% API availability fast/slow burn-rate alerts on
 *   `peal.http.requests`, per-surface p95 latency SLO on
 *   `http.server.request.duration`, publishing p95 lag < 2m, webhook p95
 *   delivery < 1m, and all-16-domain lag/failure coverage.
 * - Crons: uses `peal.cron.runs` (seeded at 0 on startup by `initCronMetrics`)
 *   for immediate failure alerts and restart-safe freshness checks, eliminating
 *   the blind `offset -2h`/`-26h` window.
 * - Data, Collector, Frontend & Cost: covers `peal.product_analytics.events`,
 *   `peal.client_errors`, collector drop/export-failure self-metrics, Postgres
 *   connections/down/deadlocks, container OOM/crashloops, and 60%/80% Axiom
 *   monthly ingest budget guardrails.
 *
 * `peal-server/test/MonitoredSignals.test.ts` pins every metric, label, and log
 * body read here to what emits it.
 */
export const monitorsOf = (settings: TelemetrySettings): ReadonlyArray<MonitorSettings> => {
  const { traces, logs, metrics } = settings.datasets;
  const metric = (name: string) => mpl(metrics.name, name);
  const consumers = `\`domain.consumer\` in ${list(publishingConsumers)}`;
  const tracesDs = apl(traces.name);
  const logsDs = apl(logs.name);

  return [
    {
      id: "silent",
      title: "The stage sends no telemetry",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "No span and no log line arrived for 15 minutes: the stage, its collector, or Axiom ingest stopped.",
        action:
          "Check status.peal.social and the Cloudflare canary first, then inspect the Collector swarm service logs.",
        startQuery: `union ${tracesDs}, ${logsDs} | summarize count() by ['service.name'], bin(_time, 5m)`,
      }),
      query: {
        apl: [`union ${tracesDs}, ${logsDs}`, "| summarize count()"].join("\n"),
      },
      operator: "Below",
      threshold: 1,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: true,
      wakesRoutine: false,
    },
    {
      id: "failing-requests",
      title: "The Api fails requests (fast burn)",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "99.9% API availability fast burn: HTTP 5xx rate exceeded 2% over 5 minutes for 3 consecutive minutes (peal.http.requests).",
        action:
          "Inspect failing routes, release SHA (service.version), and trace_id in answered logs and traces; roll back if tied to a recent deploy.",
        startQuery: `${logsDs} | where ['service.name'] == "peal-api" and body == "answered" and toint(${logAttribute("http.status")}) >= 500 | project _time, ['service.version'], ${logAttribute("http.route")}, ${logAttribute("http.status")}, ${logAttribute("trace_id")} | take 50`,
      }),
      query: { mpl: httpErrorRate(metrics.name) },
      operator: "AboveOrEqual",
      threshold: 0.02,
      intervalMinutes: 1,
      rangeMinutes: 5,
      triggerAfterNPositiveResults: 3,
      triggerFromNRuns: 3,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "api-availability-slow-burn",
      title: "API error budget burning (slow burn)",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "99.9% API availability slow burn (6x): HTTP 5xx rate exceeded 0.6% over 60 minutes on peal.http.requests.",
        action:
          "Group 5xx responses by http.route, peal.surface, and service.version to fix the chronic failure before the monthly SLO budget exhausts.",
        startQuery: `${logsDs} | where body == "answered" and toint(${logAttribute("http.status")}) >= 500 | summarize count() by ['service.version'], tostring(${logAttribute("http.route")}), tostring(${logAttribute("peal.surface")})`,
      }),
      query: { mpl: httpErrorRate(metrics.name) },
      operator: "AboveOrEqual",
      threshold: 0.006,
      intervalMinutes: 5,
      rangeMinutes: 60,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "api-latency-slo",
      title: "HTTP p95 latency exceeds SLO",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "Per-surface HTTP p95 latency exceeded 2 seconds over 15 minutes for 10 minutes (http.server.request.duration).",
        action:
          "Find the slowest http.route and service.version in traces (duration > 2s are kept at 100% by tail sampling) and inspect downstream DB or platform calls.",
        startQuery: `${tracesDs} | where ['service.name'] in ("peal-api", "peal-web") and duration > 2s | summarize p95 = percentile(duration, 95), count() by ['service.version'], tostring(['attributes.http.route']) | top 20 by p95 desc`,
      }),
      query: {
        mpl: [
          metric("http.server.request.duration"),
          `| where \`peal.surface\` in ${list(["public_api", "domain", "auth", "mcp"])}`,
          "| bucket by `peal.surface` to 15m using interpolate_cumulative_histogram(rate, 0.95)",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 2,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "error-logs",
      title: "The server logs errors",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "Peal services logged more than 5 error records in 10 minutes (client error reports counted separately).",
        action:
          "Group error logs by service.name, service.version, and body, then follow trace_id to the failing dependency.",
        startQuery: `${logsDs} | where ['service.name'] in ("peal-api", "peal-runner", "peal-web", "peal-blog", "peal-docs") and severity_number >= 17 and body != "The web app reported an error" | summarize count(), any(trace_id) by ['service.name'], ['service.version'], body | take 25`,
      }),
      query: {
        apl: [
          logsDs,
          // OTLP severity numbers 17 to 24 are errors and fatal errors.
          `| where ['service.name'] in ("peal-api", "peal-runner", "peal-web", "peal-blog", "peal-docs") and severity_number >= 17`,
          // The web app's reports (`peal-server/ClientErrors`), counted apart.
          `| where body != "The web app reported an error"`,
          "| summarize count()",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 5,
      intervalMinutes: 5,
      rangeMinutes: 10,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "client-errors-spike",
      title: "Frontend client errors spiked",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "More than 20 redacted browser errors were reported to /api/client-errors in 15 minutes (peal.client_errors).",
        action:
          "Inspect client error logs by kind, release, and trace_id and cross-reference unminified stacks in PostHog EU Error Tracking.",
        startQuery: `${logsDs} | where body == "The web app reported an error" | summarize count(), any(${logAttribute("peal.client_error.trace_id")}) by tostring(${logAttribute("peal.web.release")}), tostring(${logAttribute("peal.client_error.kind")}), tostring(${logAttribute("exception.message")}) | take 25`,
      }),
      query: {
        mpl: [
          metric("peal.client_errors"),
          "| map increase",
          "| align using sum",
          "| group using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 20,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "client-errors-dropped",
      title: "Frontend client error reports are being dropped",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "More than 10 browser error reports were dropped by /api/client-errors in 15 minutes (peal.client_errors.dropped).",
        action:
          "Check rate-limit or payload-size rejections on /api/client-errors to confirm whether a client error loop or bad payload format is hitting intake.",
        startQuery: `${logsDs} | where ${logAttribute("http.route")} == "/api/client-errors" | summarize count() by tostring(${logAttribute("http.status")})`,
      }),
      query: {
        mpl: [
          metric("peal.client_errors.dropped"),
          "| map increase",
          "| align using sum",
          "| group using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 10,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "product-analytics-dropped",
      title: "Product analytics events are failing or dropping",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "More than 10 PostHog EU product analytics events were dropped, failed, or rejected in 15 minutes (peal.product_analytics.events).",
        action:
          "Inspect runner/API warnings around PostHog EU delivery and check PEAL_POSTHOG_KEY and PostHog EU status.",
        startQuery: `${logsDs} | where body contains "analytics" or body contains "PostHog" | project _time, ['service.name'], severity_text, body | take 30`,
      }),
      query: {
        mpl: [
          metric("peal.product_analytics.events"),
          `| where outcome in ${list(["dropped", "failed", "rejected"])}`,
          "| map increase",
          "| align using sum",
          "| group by outcome using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 10,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "product-analytics-invalid",
      title: "Product analytics rejected invalid or disallowed event payloads",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "One or more server product analytics events failed ProductEvent schema or PII-gate validation in 15 minutes (peal.product_analytics.events outcome=invalid).",
        action:
          "Inspect server warnings for the rejected event name and fix the caller so no forbidden key or raw user content reaches PostHog EU.",
        startQuery: `${logsDs} | where body startswith "Left out a " or body == "Product analytics failed" | project _time, ['service.name'], ['service.version'], severity_text, ${logAttribute("peal.product_analytics.event")}, body | take 30`,
      }),
      query: {
        mpl: [
          metric("peal.product_analytics.events"),
          `| where outcome == "invalid"`,
          "| map increase",
          "| align using sum",
          "| group using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 0,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "product-analytics-correlation-missing",
      title: "Product analytics events missing trace or workspace correlation",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "More than 10 product analytics events were emitted without trace_id or workspace_id in 15 minutes (peal.product_analytics.correlation).",
        action:
          "Inspect recent deploys to DomainEvents.ts, Answers.ts, or Billing emitters to restore trace_id and workspace_id propagation.",
        startQuery: `${tracesDs} | where ['service.name'] in ("peal-api", "peal-runner") and isnotnull(['attributes.custom']['peal.surface']) | summarize count() by ['service.name'], name, tostring(['attributes.custom']['peal.surface']) | top 25 by count_ desc`,
      }),
      query: {
        mpl: [
          metric("peal.product_analytics.correlation"),
          `| where status in ${list(["missing_trace", "missing_workspace"])}`,
          "| map increase",
          "| align using sum",
          "| group by status using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 10,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "posthog-relay-5xx",
      title: "PostHog first-party relay (/pulse) is returning 5xx errors",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "More than 5 server errors occurred on peal-web's /pulse/* PostHog EU relay in 15 minutes.",
        action:
          "Check PostHog EU ingest reachability from peal-web and inspect /pulse/* error logs and trace_id.",
        startQuery: `${logsDs} | where ['service.name'] == "peal-web" and severity_number >= 17 and tostring(${logAttribute("http.route")}) startswith "/pulse" | project _time, ['service.version'], ${logAttribute("http.route")}, ${logAttribute("http.response.status_code")}, ${logAttribute("trace_id")}, body | take 30`,
      }),
      query: {
        apl: [
          logsDs,
          `| where ['service.name'] == "peal-web" and severity_number >= 17 and tostring(${logAttribute("http.route")}) startswith "/pulse"`,
          "| summarize count()",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 5,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "billing-webhooks-failing",
      title: "Stripe billing webhooks are failing or rejected",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "More than 3 inbound Stripe webhook deliveries failed or were rejected in 15 minutes (peal.billing.webhooks).",
        action:
          "Inspect Peal.Billing.receiveEvent traces by stripe.event_id, verify webhook signing secrets, and check Postgres availability.",
        startQuery: `${tracesDs} | where name in ("Peal.Billing.receiveEvent", "Peal.Billing.receiveThinEvent") | project _time, trace_id, name, ['status.code'], ['attributes.custom']['stripe.event_id'], ['attributes.custom']['stripe.customer_id'], ['attributes.custom']['peal.billing_account_id'] | take 30`,
      }),
      query: {
        mpl: [
          metric("peal.billing.webhooks"),
          `| where outcome in ${list(["failed", "rejected"])}`,
          "| map increase",
          "| align using sum",
          "| group by kind, outcome using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 3,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "billing-metering-failing",
      title: "Stripe usage metering calls are failing or refused",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "One or more outbound Stripe billing meter reports were refused or unavailable in 15 minutes (peal.billing.metering).",
        action:
          "Inspect Peal.Billing.meterEvent spans by stripe.customer_id and peal.billing.event_name to prevent unbilled usage or revenue drift.",
        startQuery: `${tracesDs} | where name == "Peal.Billing.meterEvent" and ['status.code'] == "ERROR" | project _time, trace_id, ['attributes.custom']['stripe.customer_id'], ['attributes.custom']['peal.billing.event_name'], ['status.message'] | take 30`,
      }),
      query: {
        mpl: [
          metric("peal.billing.metering"),
          `| where outcome in ${list(["refused", "unavailable"])}`,
          "| map increase",
          "| align using sum",
          "| group by outcome using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 0,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "billing-reconciliation-failed",
      title: "Stripe billing reconciliation errored",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "One or more Stripe <-> PostHog billing reconciliation runs failed to collect data (peal.billing.reconciliation.runs outcome=error).",
        action:
          "Inspect runner ERROR logs for `Stripe billing reconciliation failed` and verify Stripe credentials and PEAL_POSTHOG_PERSONAL_API_KEY scopes (`person:write` and `query:read`).",
        startQuery: `${logsDs} | where body contains "Stripe billing reconciliation" | project _time, ['service.name'], ['service.version'], severity_text, body, trace_id | take 20`,
      }),
      query: {
        mpl: [
          metric("peal.billing.reconciliation.runs"),
          '| where outcome == "error"',
          "| map increase",
          "| align using sum",
          "| group using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 0,
      intervalMinutes: 15,
      rangeMinutes: 60,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "billing-reconciliation-drift",
      title: "Stripe and PostHog billing reconciliation detected drift",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "Daily Stripe <-> PostHog <-> Billing reconciliation detected non-zero revenue, invoice, subscription, meter, or customer linkage drift (peal.billing.reconciliation.drift).",
        action:
          "Inspect runner warning logs for `Stripe billing reconciliation detected drift` and reconcile missing Stripe webhook events or orphaned customers.",
        startQuery: `${logsDs} | where body == "Stripe billing reconciliation detected drift" | project _time, ['service.version'], body, trace_id | take 10`,
      }),
      query: {
        mpl: [
          metric("peal.billing.reconciliation.drift"),
          "| align using max",
          "| group by kind using max",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 0,
      intervalMinutes: 15,
      rangeMinutes: 60,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "publishing-stalled",
      title: "Publishing lag exceeds 2m SLO",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "Publishing p95 lag exceeded the 2-minute SLO (120s on domain.lag of Dispatch and SendTarget) for 10 minutes.",
        action:
          "Check peal-runner replicas, Postgres lock contention, and platform HTTP 429/5xx spikes in traces for Dispatch/SendTarget.",
        startQuery: `${tracesDs} | where tostring(['attributes.custom']['domain.policy']) == "Dispatch" or tostring(['attributes.custom']['domain.saga']) == "SendTarget" | summarize count(), p95 = percentile(duration, 95) by name, ['status.code'], ['service.version']`,
      }),
      // Milliseconds from an event's commit to its handling (Alchemy Domain's histogram).
      query: {
        mpl: [
          metric("domain.lag"),
          `| where ${consumers}`,
          "| bucket to 15m using interpolate_cumulative_histogram(rate, 0.95)",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 120_000,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "publishing-runs-failing",
      title: "Publishing steps keep failing",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "More than 5 runs of publishing steps (Dispatch, SendTarget) failed in 30 minutes; the cluster is retrying them.",
        action:
          "Inspect peal-runner error logs and SendTarget traces to identify the failing social platform or expired token.",
        startQuery: `${tracesDs} | where (tostring(['attributes.custom']['domain.policy']) == "Dispatch" or tostring(['attributes.custom']['domain.saga']) == "SendTarget") and ['status.code'] == "ERROR" | project _time, trace_id, name, ['status.message'], ['service.version'] | take 30`,
      }),
      query: {
        mpl: [
          metric("domain.runs"),
          `| where ${consumers} and \`domain.outcome\` != "ok"`,
          "| map increase",
          "| align using sum",
          "| group using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 5,
      intervalMinutes: 5,
      rangeMinutes: 30,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "domain-lag-high",
      title: "A domain model consumer is lagging",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "One of the 16 domain models exceeded 5 minutes p95 consumer lag (domain.lag) for 10 minutes.",
        action:
          "Identify the lagging domain.consumer in runner logs/traces and verify runner CPU, heap, and Postgres queries.",
        startQuery: `${tracesDs} | where ['service.name'] == "peal-runner" | extend consumer = coalesce(tostring(['attributes.custom']['domain.policy']), tostring(['attributes.custom']['domain.saga']), tostring(['attributes.custom']['domain.projection']), tostring(['attributes.custom']['domain.view'])) | where isnotempty(consumer) | summarize p95 = percentile(duration, 95), errors = countif(['status.code'] == "ERROR") by consumer | top 16 by p95 desc`,
      }),
      query: {
        mpl: [
          metric("domain.lag"),
          "| bucket by `domain.consumer` to 15m using interpolate_cumulative_histogram(rate, 0.95)",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 300_000,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "domain-runs-failing",
      title: "A domain model consumer keeps failing",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "A domain consumer across the 16 models failed more than 10 runs in 30 minutes (domain.runs).",
        action:
          "Inspect runner ERROR logs and trace_id for the failing domain.consumer and service.version.",
        startQuery: `${logsDs} | where ['service.name'] == "peal-runner" and severity_number >= 17 | summarize count(), any(trace_id) by ['service.version'], body | take 25`,
      }),
      query: {
        mpl: [
          metric("domain.runs"),
          '| where `domain.outcome` != "ok"',
          "| map increase",
          "| align using sum",
          "| group by `domain.consumer` using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 10,
      intervalMinutes: 5,
      rangeMinutes: 30,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "webhooks-delivery-slo",
      title: "Webhook delivery latency exceeds 1m SLO",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "Outbound webhook p95 delivery duration exceeded the 60-second SLO over 15 minutes (peal.webhooks.delivery.duration).",
        action:
          "Check outbound webhook consumer backlog and slow customer endpoints in peal-runner traces.",
        startQuery: `${tracesDs} | where ['service.name'] == "peal-runner" and name contains "webhook" | summarize p95 = percentile(duration, 95), count() by name, ['status.code']`,
      }),
      query: {
        mpl: [
          metric("peal.webhooks.delivery.duration"),
          "| bucket to 15m using interpolate_cumulative_histogram(rate, 0.95)",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 60,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "webhooks-deliveries-failing",
      title: "Outbound webhooks are failing",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "More than 20 outbound customer webhook delivery attempts failed or timed out in 15 minutes (peal.webhooks.deliveries).",
        action:
          "Verify whether failures are isolated to one customer endpoint or systemic outbound egress/DNS from peal-runner.",
        startQuery: `${logsDs} | where ['service.name'] == "peal-runner" and body contains "webhook" | project _time, severity_text, body, trace_id | take 30`,
      }),
      query: {
        mpl: [
          metric("peal.webhooks.deliveries"),
          `| where outcome in ${list(["failed", "timeout", "connection", "refused"])}`,
          "| map increase",
          "| align using sum",
          "| group using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 20,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "crons-stopped",
      title: "An hourly cron stopped running",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "An hourly (or more frequent) cron completed 0 successful runs in the last 2 hours (peal.cron.runs, seeded at startup so fresh stages and restarts stay covered).",
        action:
          "Check runner logs for `The job <cron> failed` and verify ClusterCron leaders on the runners.",
        startQuery: `${logsDs} | where ['service.name'] == "peal-runner" and body contains "The job " | project _time, ['service.version'], body, trace_id | take 30`,
      }),
      query: {
        mpl: [
          metric("peal.cron.runs"),
          `| where outcome == "ok" and not (cron in ${list(dailyCrons)})`,
          "| map increase",
          "| align using sum",
          "| group by cron using sum",
        ].join("\n"),
      },
      operator: "Below",
      threshold: 1,
      intervalMinutes: 5,
      rangeMinutes: 120,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "daily-crons-stopped",
      title: "A daily cron stopped running",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "A daily cron (analyticsPurge, adsPurge, webhooksSettle, billingReconciliation) completed 0 successful runs in the last 26 hours (peal.cron.runs).",
        action:
          "Check runner logs for `The job <cron> failed` and trigger the job manually if safe after fixing the cause.",
        startQuery: `${logsDs} | where ['service.name'] == "peal-runner" and body contains "The job " | project _time, ['service.version'], body, trace_id | take 30`,
      }),
      query: {
        mpl: [
          metric("peal.cron.runs"),
          `| where outcome == "ok" and cron in ${list(dailyCrons)}`,
          "| map increase",
          "| align using sum",
          "| group by cron using sum",
        ].join("\n"),
      },
      operator: "Below",
      threshold: 1,
      intervalMinutes: 15,
      rangeMinutes: 1560,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "cron-failures",
      title: "A scheduled cron job failed",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          'One or more scheduled cron executions failed in the last 15 minutes (peal.cron.runs{outcome="failed"}).',
        action: "Read the exact error and trace_id in `The job <cron> failed` runner log lines.",
        startQuery: `${logsDs} | where ['service.name'] == "peal-runner" and body startswith "The job " | project _time, ['service.version'], body, trace_id | take 30`,
      }),
      query: {
        mpl: [
          metric("peal.cron.runs"),
          '| where outcome == "failed"',
          "| map increase",
          "| align using sum",
          "| group by cron using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 0,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "collector-dropping",
      title: "OTel collector is dropping or failing exports",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "The OpenTelemetry collector refused or failed to export spans, logs, or metrics to Axiom in the last 10 minutes.",
        action:
          "Inspect Collector service logs (`docker service logs`), memory_limiter pressure, and Axiom ingest status/cap.",
        startQuery: `${logsDs} | summarize count() by ['service.name'], bin(_time, 1m)`,
      }),
      query: {
        mpl: [
          "(",
          "  (",
          `    ${metric("otelcol_exporter_send_failed_spans")} | map increase | align using sum | group using sum,`,
          `    ${metric("otelcol_exporter_send_failed_log_records")} | map increase | align using sum | group using sum`,
          "  ) | compute export_err using +,",
          "  (",
          `    ${metric("otelcol_exporter_send_failed_metric_points")} | map increase | align using sum | group using sum,`,
          `    ${metric("otelcol_processor_refused_spans")} | map increase | align using sum | group using sum`,
          "  ) | compute drop_err using +",
          ")",
          "| compute total_dropped using +",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 0,
      intervalMinutes: 5,
      rangeMinutes: 10,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "postgres-down",
      title: "Postgres service is down",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          'Postgres swarm service has fewer than desired running replicas (peal_service_running{service="postgres"} < 1).',
        action:
          "SSH into the server immediately and inspect `docker service ps` and `docker service logs` for Postgres.",
        startQuery: `${logsDs} | where severity_number >= 17 | project _time, ['service.name'], body | take 30`,
      }),
      query: {
        mpl: [
          metric("peal_service_running"),
          '| where service == "postgres"',
          "| align using min",
          "| group using min",
        ].join("\n"),
      },
      operator: "Below",
      threshold: 1,
      intervalMinutes: 2,
      rangeMinutes: 5,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "postgres-connections-high",
      title: "Postgres connection pool is near exhaustion",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "Postgres active+idle backends exceeded 80% of max_connections for 10 minutes (postgresql.backends / postgresql.connection.max).",
        action:
          "Inspect pg_stat_activity for leaked/blocked connections and verify runner + API pool limits against Memory.ts.",
        startQuery: `${tracesDs} | where ['service.name'] in ("peal-api", "peal-runner") and duration > 1s | summarize count(), p95 = percentile(duration, 95) by name | top 20 by count_ desc`,
      }),
      query: {
        mpl: [
          "(",
          `  ${metric("postgresql.backends")}`,
          "  | align to 5m using avg",
          "  | group using sum,",
          `  ${metric("postgresql.connection.max")}`,
          "  | align to 5m using avg",
          "  | group using max",
          ")",
          "| compute usage_ratio using /",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 0.8,
      intervalMinutes: 5,
      rangeMinutes: 10,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "postgres-deadlocks",
      title: "Postgres deadlocks detected",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "One or more Postgres deadlocks occurred in the last 15 minutes (postgresql.deadlocks).",
        action:
          "Correlate runner/API SQL errors in logs with the timestamp to identify the conflicting concurrent transaction pair.",
        startQuery: `${logsDs} | where body contains "deadlock" or body contains "40P01" | project _time, ['service.name'], ['service.version'], body, trace_id | take 25`,
      }),
      query: {
        mpl: [
          metric("postgresql.deadlocks"),
          "| map increase",
          "| align using sum",
          "| group using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 0,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "container-oom",
      title: "A container was OOM-killed",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "One or more Peal containers were OOM-killed by the kernel in the last 15 minutes (peal_container_oom_killed > 0).",
        action:
          "Inspect `docker service ps` for the affected service and review its share in peal-server/src/Docker/Memory.ts.",
        startQuery: `${logsDs} | where severity_number >= 17 | summarize count() by ['service.name'], ['service.version']`,
      }),
      query: {
        mpl: [
          metric("peal_container_oom_killed"),
          "| align using last",
          "| group by service using max",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 0,
      intervalMinutes: 2,
      rangeMinutes: 10,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "service-crashloop",
      title: "A server process is crash-looping",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "peal-api or peal-runner restarted more than 4 times in 15 minutes (peal.process.starts).",
        action:
          "Check startup exceptions in logs for the latest service.version and roll back the deploy if broken.",
        startQuery: `${logsDs} | where ['service.name'] in ("peal-api", "peal-runner") and severity_number >= 17 | project _time, ['service.name'], ['service.version'], body | take 30`,
      }),
      query: {
        mpl: [
          metric("peal.process.starts"),
          "| map increase",
          "| align using sum",
          "| group using sum",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 4,
      intervalMinutes: 5,
      rangeMinutes: 15,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: true,
    },
    {
      id: "disk-almost-full",
      title: "The server's disk is almost full",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "Less than 10% of the server's root filesystem has been free for 10 minutes (system.filesystem.usage).",
        action:
          "Check Postgres WAL growth, Docker build cache, and journald usage on the host before writes fail.",
        startQuery: `${logsDs} | summarize count() by ['service.name']`,
      }),
      query: {
        mpl: share(
          metric("system.filesystem.usage"),
          `mountpoint == "/" and state == "free"`,
          `mountpoint == "/"`,
        ),
      },
      operator: "Below",
      threshold: 0.1,
      intervalMinutes: 5,
      rangeMinutes: 5,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "memory-low",
      title: "The server runs out of memory",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "Less than 10% of the server's memory has been free or reclaimable for 15 minutes (system.memory.usage).",
        action:
          "Inspect per-service heap usage (peal.runtime.heap.used_ratio) and check shares in peal-server/src/Docker/Memory.ts.",
        startQuery: `${logsDs} | summarize count() by ['service.name']`,
      }),
      query: {
        mpl: share(
          metric("system.memory.usage"),
          `state in ${list(["free", "cached", "buffered", "slab_reclaimable"])}`,
          "",
        ),
      },
      operator: "Below",
      threshold: 0.1,
      intervalMinutes: 5,
      rangeMinutes: 5,
      triggerAfterNPositiveResults: 3,
      triggerFromNRuns: 3,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "raid-degraded",
      title: "A RAID array is degraded",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "An md RAID array is missing a disk and running degraded (peal_host_raid_degraded > 0).",
        action:
          "Run `cat /proc/mdstat` and `sudo mdadm --detail` on the server and follow the Servers stack failed-disk runbook.",
        startQuery: `${logsDs} | take 1`,
      }),
      query: {
        mpl: [metric("peal_host_raid_degraded"), "| align using last", "| group using max"].join(
          "\n",
        ),
      },
      operator: "Above",
      threshold: 0,
      intervalMinutes: 5,
      rangeMinutes: 45,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "disk-failing",
      title: "A disk reports that it is failing",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "A disk SMART health check reported failing or prefail threshold crossed (peal_host_disks_failing > 0).",
        action:
          "Run `sudo smartctl -a /dev/<disk>` for each disk from `lsblk` and schedule replacement per the failed-disk runbook.",
        startQuery: `${logsDs} | take 1`,
      }),
      query: {
        mpl: [metric("peal_host_disks_failing"), "| align using last", "| group using max"].join(
          "\n",
        ),
      },
      operator: "Above",
      threshold: 0,
      intervalMinutes: 5,
      rangeMinutes: 45,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "backup-stale",
      title: "The database has no recent backup",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "No database backup finished in the last 25 hours (peal_backup_last_success_timestamp).",
        action:
          "Inspect `docker service logs` for PostgresBackups and verify R2 backup bucket credentials and connectivity.",
        startQuery: `${logsDs} | take 1`,
      }),
      query: { mpl: advancedWithin(metric("peal_backup_last_success_timestamp"), "", "", 25) },
      operator: "BelowOrEqual",
      threshold: 0,
      intervalMinutes: 10,
      rangeMinutes: 20,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "backups-unreported",
      title: "The backups' scheduler reports no backup",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "PostgresBackups reported no heartbeat for 60 minutes (peal_backup_last_success_timestamp).",
        action:
          "Inspect `docker service ps` and logs for PostgresBackups to confirm it is running and reaching otel-collector.",
        startQuery: `${logsDs} | take 1`,
      }),
      query: {
        mpl: [
          metric("peal_backup_last_success_timestamp"),
          "| align using count",
          "| group using sum",
        ].join("\n"),
      },
      operator: "Below",
      threshold: 1,
      intervalMinutes: 10,
      rangeMinutes: 60,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: true,
      wakesRoutine: false,
    },
    {
      id: "backup-failed",
      title: "The last database backup failed",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "The most recent database backup attempt failed (peal_backup_last_failure_timestamp > peal_backup_last_success_timestamp).",
        action:
          "Read PostgresBackups logs; a stanza mismatch indicates a recreated database and requires stanza reconciliation.",
        startQuery: `${logsDs} | take 1`,
      }),
      query: {
        mpl: [
          "(",
          `  ${metric("peal_backup_last_failure_timestamp")}`,
          "  | align using max",
          "  | group using max,",
          `  ${metric("peal_backup_last_success_timestamp")}`,
          "  | align using max",
          "  | group using max",
          ")",
          "| compute newer using -",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 0,
      intervalMinutes: 10,
      rangeMinutes: 20,
      triggerAfterNPositiveResults: 1,
      triggerFromNRuns: 1,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "ingest-budget-60pct",
      title: "Axiom ingest pace above 60% of monthly cap",
      severity: "warning",
      description: describeMonitor({
        severity: "warning",
        summary:
          "Estimated Axiom trace+log ingest exceeded 83 MB/hour (~60% of the 100 GB / $25 monthly cap) for 30 minutes.",
        action:
          "Identify the top span/log producer by service.name and name, then tighten PEAL_TELEMETRY_TRACE_SAMPLE_PCT or silence noisy logs.",
        startQuery: `union ${tracesDs}, ${logsDs} | summarize events = count(), est_mb = round(todouble(count()) * 0.00065, 2) by ['service.name'], name | top 20 by events desc`,
      }),
      query: {
        apl: [
          `union ${tracesDs}, ${logsDs}`,
          "| summarize est_mb = todouble(count()) * 0.00065",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 83,
      intervalMinutes: 15,
      rangeMinutes: 60,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: false,
    },
    {
      id: "ingest-budget-80pct",
      title: "Axiom ingest pace above 80% of monthly cap",
      severity: "critical",
      description: describeMonitor({
        severity: "critical",
        summary:
          "Estimated Axiom trace+log ingest exceeded 111 MB/hour (~80% of the 100 GB / $25 monthly cap) for 30 minutes — ingest will pause if unchecked.",
        action:
          "Immediately drop PEAL_TELEMETRY_TRACE_SAMPLE_PCT to 1–5% or stop the runaway emitter before Axiom pauses ingest.",
        startQuery: `union ${tracesDs}, ${logsDs} | summarize events = count(), est_mb = round(todouble(count()) * 0.00065, 2) by ['service.name'], name, body | top 20 by events desc`,
      }),
      query: {
        apl: [
          `union ${tracesDs}, ${logsDs}`,
          "| summarize est_mb = todouble(count()) * 0.00065",
        ].join("\n"),
      },
      operator: "Above",
      threshold: 111,
      intervalMinutes: 15,
      rangeMinutes: 60,
      triggerAfterNPositiveResults: 2,
      triggerFromNRuns: 2,
      alertOnNoData: false,
      wakesRoutine: false,
    },
  ];
};
