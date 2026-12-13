import { untracedExactPaths, untracedPathPrefixes } from "../Telemetry.ts";
import type { AppSettings } from "./Settings.ts";

/**
 * The collector's own settings, as a stage's deploy gives them. Nothing
 * here is a secret: a token or a header's value reaches the collector in
 * its service's environment, and the configuration names the variable
 * (`${env:NAME}`), never the value.
 */
export interface CollectorOptions {
  /** Development's pipelines, or a server's (with the host's metrics). */
  readonly telemetry: AppSettings["telemetry"];
  /** The collector's budget in MiB (`Memory.ts`), which its `memory_limiter` holds the pipelines below. */
  readonly memoryMiB: number;
  /** The stage's name, which every record carries as `deployment.environment.name`. */
  readonly stage: string;
  /** Peal's own stages: Axiom's datasets. */
  readonly axiom: AxiomExport | undefined;
  /** An operator's own OTLP endpoint (`PEAL_TELEMETRY_OTLP_ENDPOINT`), mostly a self-hoster's. */
  readonly operator: OperatorExport | undefined;
  /**
   * Percentage (0–100) of fast, healthy traces kept by tail sampling
   * (`PEAL_TELEMETRY_TRACE_SAMPLE_PCT`). Defaults to `defaultTraceSamplePercent` (10%).
   * Errors, 5xx, slow traces, publishing, billing, and auth failures are always kept at 100%.
   */
  readonly traceSamplePercent?: number;
  /**
   * Optional Postgres monitoring target for the collector's `postgresql` receiver
   * (read-only `peal_metrics` role; password travels only via env var).
   */
  readonly postgres?: PostgresScrapeOptions;
}

/** Connection settings for the collector's `postgresql` receiver (secret stays in env). */
export interface PostgresScrapeOptions {
  readonly endpoint: string;
  readonly username: string;
  readonly database: string;
  readonly passwordVariable?: string;
}

/** Environment variable carrying the read-only `peal_metrics` Postgres password into the collector. */
export const postgresMetricsPasswordVariable = "POSTGRES_METRICS_PASSWORD";

/** Default tail-sampling rate (%) for fast, healthy traces. */
export const defaultTraceSamplePercent = 10;

/** Parses `PEAL_TELEMETRY_TRACE_SAMPLE_PCT` (0–100, default 10). */
export const parseTraceSamplePercent = (text: string | undefined): number => {
  if (text === undefined || text.trim() === "") return defaultTraceSamplePercent;
  const parsed = Number(text.trim());
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
    throw new Error("PEAL_TELEMETRY_TRACE_SAMPLE_PCT must be a number between 0 and 100.");
  }
  return parsed;
};

/** Where Axiom takes a stage's records: its edge, and each signal's dataset. */
export interface AxiomExport {
  readonly edgeUrl: string;
  readonly datasets: { readonly traces: string; readonly logs: string; readonly metrics: string };
}

/** A self-hoster's OTLP/HTTP endpoint, and the names of the headers it wants (their values travel apart). */
export interface OperatorExport {
  readonly endpoint: string;
  readonly headers: ReadonlyArray<string>;
}

/** The variable the collector reads Axiom's ingest token from. */
export const axiomTokenVariable = "AXIOM_INGEST_TOKEN";

/** The variable the collector reads the value of the operator's `index`th header from. */
export const operatorHeaderVariable = (index: number) => `PEAL_TELEMETRY_OTLP_HEADER_${index}`;

/** The resource attribute that names a record's stage, OpenTelemetry's current name. */
export const stageAttribute = "deployment.environment.name";

/**
 * The attributes that carry an end user's IP address, which the collector
 * deletes from every span, log record and data point before any store or
 * export. The server's HTTP spans set `client.address` (Effect's tracer
 * middleware: the connection's address, or the one the edge forwarded);
 * the others are the names older conventions, other instrumentations and
 * proxies give the same, and the request headers an edge puts it in,
 * should a tracer ever record them (`http.request.header.<name>`).
 */
export const clientAddressAttributes: ReadonlyArray<string> = [
  "client.address",
  "network.peer.address",
  "net.peer.ip",
  "net.sock.peer.addr",
  "http.client_ip",
  ...[
    "x-forwarded-for",
    "x-real-ip",
    "cf-connecting-ip",
    "true-client-ip",
    "forwarded",
    "x-client-ip",
  ].map((header) => `http.request.header.${header}`),
];

/**
 * HTTP header attributes that carry credentials or session cookies, deleted
 * from every span, log record, and metric data point before export.
 */
export const sensitiveHeaderAttributes: ReadonlyArray<string> = [
  "http.request.header.authorization",
  "http.request.header.proxy-authorization",
  "http.request.header.cookie",
  "http.request.header.x-api-key",
  "http.response.header.set-cookie",
];

/** A header of `PEAL_TELEMETRY_OTLP_HEADERS`: its name, and its value, which only the collector's environment holds. */
export interface OperatorHeader {
  readonly name: string;
  readonly value: string;
}

/**
 * `PEAL_TELEMETRY_OTLP_HEADERS`, in OpenTelemetry's own form for
 * `OTEL_EXPORTER_OTLP_HEADERS`: `name=value` pairs separated by commas, each
 * value URL-encoded. A pair without a name or an `=` is refused, naming
 * its position and never its value.
 */
export const parseOperatorHeaders = (text: string | undefined): ReadonlyArray<OperatorHeader> => {
  if (text === undefined || text.trim() === "") return [];
  return text.split(",").map((pair, index) => {
    const at = pair.indexOf("=");
    const name = at > 0 ? pair.slice(0, at).trim() : "";
    if (name === "" || !/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/u.test(name)) {
      throw new Error(`PEAL_TELEMETRY_OTLP_HEADERS: pair ${index + 1} is not name=value.`);
    }
    return { name, value: decodeURIComponent(pair.slice(at + 1).trim()) };
  });
};

/** The collector's `memory_limiter` within a budget of `memoryMiB`. */
export const memoryLimiterOf = (memoryMiB: number) => ({
  check_interval: "1s",
  limit_mib: Math.floor((memoryMiB * 4) / 5),
  spike_limit_mib: Math.floor(memoryMiB / 5),
});

type Pipeline = { receivers: Array<string>; processors: Array<string>; exporters: Array<string> };

/**
 * Whether a stage's collector has anywhere to send: Axiom, an operator's
 * endpoint, or both. A stage with neither runs no collector, and its
 * processes export nothing (`CollectorRuns` in `peal-server/Telemetry`).
 */
export const sendsAnywhere = (options: Pick<CollectorOptions, "axiom" | "operator">): boolean =>
  options.axiom !== undefined || options.operator !== undefined;

/**
 * The OpenTelemetry collector's configuration for a stage, as an object
 * (`collectorConfigText` writes it as JSON, which the collector reads as
 * YAML). The processes post OTLP to it on 4317 and 4318; it sends every
 * signal to Axiom's three datasets and to an operator's own endpoint,
 * where the stage has them, every record without its client's address
 * (`clientAddressAttributes`). A stage with neither has no collector
 * (`sendsAnywhere`), and its configuration is refused. The metrics take
 * the cumulative temporality Effect uses by default.
 */
/** Additional internal service healthcheck paths dropped from trace pipelines. */
export const untracedServiceHealthPaths: ReadonlyArray<string> = [
  "/healthz",
  "/_emdash/api/health",
];

/** OTTL conditions matching spans for untraced paths (probes, short-link redirects, capability links). */
export const untracedSpanConditions = (): ReadonlyArray<string> => [
  ...[...untracedExactPaths, ...untracedServiceHealthPaths].map(
    (path) => `attributes["url.path"] == "${path}"`,
  ),
  ...untracedPathPrefixes.map((prefix) => `IsMatch(attributes["url.path"], "^${prefix}")`),
];

/**
 * Collector internal self-observability metrics exported to Axiom / the operator.
 * Every other `otelcol_*` metric is dropped so collector health adds minimal series.
 */
export const collectorInternalMetrics: ReadonlyArray<string> = [
  "otelcol_exporter_send_failed_spans",
  "otelcol_exporter_send_failed_log_records",
  "otelcol_exporter_send_failed_metric_points",
  "otelcol_processor_refused_spans",
  "otelcol_processor_refused_log_records",
  "otelcol_processor_refused_metric_points",
  "otelcol_exporter_queue_size",
  "otelcol_exporter_queue_capacity",
  "otelcol_process_memory_rss",
];

/** Defense-in-depth regex patterns applied at the collector to scrub leaked PII and secrets. */
export const collectorRedactionRules: ReadonlyArray<{
  readonly name: string;
  readonly pattern: string;
  readonly replacement: string;
}> = [
  {
    name: "email",
    pattern: "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}",
    replacement: "[email]",
  },
  {
    name: "jwt",
    pattern: "eyJ[A-Za-z0-9_-]*\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]*",
    replacement: "[token]",
  },
  {
    name: "peal_key",
    pattern: "peal_[A-Za-z0-9_-]+",
    replacement: "[key]",
  },
  {
    name: "provider_secret",
    pattern:
      "(?:sk|rk)_(?:test|live)_[A-Za-z0-9]+|whsec_[A-Za-z0-9]+|ph[cx]_[A-Za-z0-9]{16,}|xaa[t]-[A-Za-z0-9_-]{8,}|gh[pos]_[A-Za-z0-9]{20,}|sk-(?:ant|proj)-[A-Za-z0-9_-]{16,}",
    replacement: "[key]",
  },
  {
    name: "auth_header",
    pattern: "(?:Bearer|Basic|Token)\\s+[A-Za-z0-9._~+/=-]+",
    replacement: "[token]",
  },
];

const redactTargetStatements = (target: string): ReadonlyArray<string> =>
  collectorRedactionRules.map(
    ({ pattern, replacement }) =>
      `replace_pattern(${target}, "${pattern.replaceAll("\\", "\\\\")}", "${replacement}") where ${target} != nil`,
  );

/** OTTL statements normalizing raw `url.path` IDs into low-cardinality `http.route`. */
const normalizeRouteStatements: ReadonlyArray<string> = [
  'set(attributes["http.route"], attributes["url.path"]) where attributes["http.route"] == nil and attributes["url.path"] != nil',
  'replace_pattern(attributes["http.route"], "/w/[^/]+", "/w/:workspace") where attributes["http.route"] != nil',
  'replace_pattern(attributes["http.route"], "/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", "/:id") where attributes["http.route"] != nil',
  'replace_pattern(attributes["http.route"], "/(?:ws|post|acc|usr|evt|del|key|lnk|med|wh|conv|run|org|sub|inv|cus|in|ch|pi|cs|si|re)_[A-Za-z0-9_-]{6,}", "/:id") where attributes["http.route"] != nil',
  'replace_pattern(attributes["http.route"], "/[0-9]{4,}", "/:id") where attributes["http.route"] != nil',
  'replace_pattern(attributes["url.path"], "/w/[^/]+", "/w/:workspace") where attributes["url.path"] != nil',
  'replace_pattern(attributes["url.path"], "/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", "/:id") where attributes["url.path"] != nil',
  'replace_pattern(attributes["url.path"], "/(?:ws|post|acc|usr|evt|del|key|lnk|med|wh|conv|run|org|sub|inv|cus|in|ch|pi|cs|si|re)_[A-Za-z0-9_-]{6,}", "/:id") where attributes["url.path"] != nil',
  'replace_pattern(attributes["url.path"], "/[0-9]{4,}", "/:id") where attributes["url.path"] != nil',
];

/** OTTL statements stripping query strings, redacting PII/secrets, and normalizing routes. */
const stripQueryStringStatements: ReadonlyArray<string> = [
  'delete_key(attributes, "url.query")',
  'replace_pattern(attributes["url.full"], "\\\\?.*$", "") where attributes["url.full"] != nil',
  'replace_pattern(attributes["url.full"], "#.*$", "") where attributes["url.full"] != nil',
];

/** Builds the smart tail-sampling configuration keeping 100% of failures/slow/critical flows and sampling healthy traffic. */
export const tailSamplingOf = (samplePercent: number) => ({
  decision_wait: "10s",
  num_traces: 50_000,
  expected_new_traces_per_sec: 100,
  policies: [
    {
      name: "errors",
      type: "status_code",
      status_code: { status_codes: ["ERROR"] },
    },
    {
      name: "http-5xx",
      type: "numeric_attribute",
      numeric_attribute: { key: "http.response.status_code", min_value: 500, max_value: 599 },
    },
    {
      name: "auth-failures",
      type: "numeric_attribute",
      numeric_attribute: { key: "http.response.status_code", min_value: 401, max_value: 403 },
    },
    {
      name: "slow-api",
      type: "and",
      and: {
        and_sub_policy: [
          {
            name: "api-services",
            type: "string_attribute",
            string_attribute: {
              key: "service.name",
              values: ["peal-api", "peal-web", "peal-blog", "peal-docs"],
            },
          },
          {
            name: "api-latency-2s",
            type: "latency",
            latency: { threshold_ms: 2000 },
          },
        ],
      },
    },
    {
      name: "slow-background",
      type: "latency",
      latency: { threshold_ms: 10_000 },
    },
    {
      name: "publishing-critical",
      type: "string_attribute",
      string_attribute: {
        key: "domain.policy",
        values: ["Dispatch"],
      },
    },
    {
      name: "publishing-send-target",
      type: "string_attribute",
      string_attribute: {
        key: "domain.saga",
        values: ["SendTarget"],
      },
    },
    {
      name: "billing-routes",
      type: "string_attribute",
      string_attribute: {
        key: "http.route",
        values: [
          "/api/stripe/events",
          "/api/stripe/events/thin",
          "/api/billing/checkout",
          "/api/billing/portal",
          "/rpc/billing",
          "/rpc/billing/w/:workspace",
          "/api/rpc/billing",
          "/api/rpc/billing/w/:workspace",
        ],
      },
    },
    {
      name: "critical-marked",
      type: "string_attribute",
      string_attribute: {
        key: "peal.critical",
        values: ["true"],
      },
    },
    {
      name: "healthy-sample",
      type: "probabilistic",
      probabilistic: { sampling_percentage: samplePercent },
    },
  ],
});

interface OtlpHttpExporter {
  readonly endpoint?: string;
  readonly traces_endpoint?: string;
  readonly logs_endpoint?: string;
  readonly metrics_endpoint?: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly compression?: string;
}

export const collectorConfig = (options: CollectorOptions) => {
  if (!sendsAnywhere(options)) {
    throw new Error(
      `The ${options.stage} stage's collector has nowhere to send: no Axiom datasets and no PEAL_TELEMETRY_OTLP_ENDPOINT.`,
    );
  }
  const server = options.telemetry === "production";
  const samplePercent = options.traceSamplePercent ?? defaultTraceSamplePercent;
  const exporters: Record<string, OtlpHttpExporter> = {};
  const first = [
    "memory_limiter",
    "attributes/client_address",
    "attributes/sensitive_headers",
    "resource/stage",
  ];
  const traces: Pipeline = {
    receivers: ["otlp"],
    processors: [...first, "filter/untraced", "transform/redact", "tail_sampling", "batch"],
    exporters: [],
  };
  const logs: Pipeline = {
    receivers: ["otlp"],
    processors: [...first, "transform/redact", "batch"],
    exporters: [],
  };
  const metrics: Pipeline = {
    receivers: [
      "otlp",
      ...(server ? ["host_metrics"] : []),
      ...(options.postgres !== undefined ? ["postgresql"] : []),
    ],
    processors: [...first, "filter/collector_internal", "batch/metrics"],
    exporters: [],
  };

  if (options.axiom !== undefined) {
    const { edgeUrl, datasets } = options.axiom;
    const edge = edgeUrl.replace(/\/+$/u, "");
    const authorization = `Bearer \${env:${axiomTokenVariable}}`;
    // One exporter per signal, as Axiom wants a dataset per signal, with
    // the dataset in a header; zstd, as Axiom's own guide sets it.
    exporters["otlp_http/axiom_traces"] = {
      traces_endpoint: `${edge}/v1/traces`,
      headers: { authorization, "x-axiom-dataset": datasets.traces },
      compression: "zstd",
    };
    exporters["otlp_http/axiom_logs"] = {
      logs_endpoint: `${edge}/v1/logs`,
      headers: { authorization, "x-axiom-dataset": datasets.logs },
      compression: "zstd",
    };
    exporters["otlp_http/axiom_metrics"] = {
      metrics_endpoint: `${edge}/v1/metrics`,
      headers: { authorization, "x-axiom-metrics-dataset": datasets.metrics },
      compression: "zstd",
    };
    traces.exporters.push("otlp_http/axiom_traces");
    logs.exporters.push("otlp_http/axiom_logs");
    metrics.exporters.push("otlp_http/axiom_metrics");
  }

  if (options.operator !== undefined) {
    exporters["otlp_http/operator"] = {
      endpoint: options.operator.endpoint,
      headers: Object.fromEntries(
        options.operator.headers.map((name, index) => [
          name,
          `\${env:${operatorHeaderVariable(index)}}`,
        ]),
      ),
    };
    for (const pipeline of [traces, logs, metrics]) pipeline.exporters.push("otlp_http/operator");
  }

  return {
    extensions: {
      // Probed by the service's health check from inside the container only.
      health_check: { endpoint: "127.0.0.1:13133" },
    },
    receivers: {
      otlp: {
        protocols: { grpc: { endpoint: "0.0.0.0:4317" }, http: { endpoint: "0.0.0.0:4318" } },
      },
      ...(server
        ? {
            // The host's disk, memory and load, from its root mounted read-only
            // at /hostfs, which the disk and memory alerts read.
            host_metrics: {
              root_path: "/hostfs",
              collection_interval: "60s",
              scrapers: {
                filesystem: { include_mount_points: { match_type: "strict", mount_points: ["/"] } },
                memory: {},
                load: {},
              },
            },
          }
        : {}),
      ...(options.postgres !== undefined
        ? {
            // Read-only Postgres operational telemetry (connections, cache hit ratio,
            // deadlocks, locks, commits/rollbacks, DB size, dead tuples).
            postgresql: {
              endpoint: options.postgres.endpoint,
              transport: "tcp",
              username: options.postgres.username,
              password: `\${env:${options.postgres.passwordVariable ?? postgresMetricsPasswordVariable}}`,
              databases: [options.postgres.database],
              collection_interval: "60s",
              tls: { insecure: true },
              metrics: {
                "postgresql.backends": { enabled: true },
                "postgresql.connection.max": { enabled: true },
                "postgresql.blocks_read": { enabled: true },
                "postgresql.commits": { enabled: true },
                "postgresql.rollbacks": { enabled: true },
                "postgresql.db_size": { enabled: true },
                "postgresql.deadlocks": { enabled: true },
                "postgresql.database.locks": { enabled: true },
                "postgresql.rows": { enabled: true },
              },
            },
          }
        : {}),
    },
    processors: {
      // By size, its budget's, never by percentage: a swarm service has no
      // memory limit of its own, so a percentage would be of the whole
      // server's. Four fifths of the budget, refusing data a fifth below
      // that, under the `GOMEMLIMIT` of nine tenths the App stack sets.
      memory_limiter: memoryLimiterOf(options.memoryMiB),
      // No end user's IP address is kept by anyone the collector exports
      // to: every pipeline of every stage.
      "attributes/client_address": {
        actions: clientAddressAttributes.map((key) => ({ key, action: "delete" })),
      },
      // Credentials and cookies never leave the collector on any pipeline.
      "attributes/sensitive_headers": {
        actions: sensitiveHeaderAttributes.map((key) => ({ key, action: "delete" })),
      },
      // Every record names its stage, wherever it is sent.
      "resource/stage": {
        attributes: [{ key: stageAttribute, value: options.stage, action: "upsert" }],
      },
      // Defense-in-depth: drop health/readiness probes, short-link redirects and
      // unsubscribe capability links even if an outer HTTP wrapper opened a span.
      "filter/untraced": {
        error_mode: "ignore",
        traces: {
          span: [...untracedSpanConditions()],
        },
      },
      // Defense-in-depth: strip query strings, redact emails/JWTs/API keys/secrets,
      // and normalize dynamic path IDs into low-cardinality `http.route`.
      "transform/redact": {
        error_mode: "ignore",
        trace_statements: [
          {
            context: "span",
            statements: [
              ...stripQueryStringStatements,
              ...normalizeRouteStatements,
              ...redactTargetStatements('attributes["url.full"]'),
              ...redactTargetStatements('attributes["url.path"]'),
              ...redactTargetStatements('attributes["http.route"]'),
              ...redactTargetStatements('attributes["db.query.text"]'),
              ...redactTargetStatements('attributes["exception.message"]'),
              ...redactTargetStatements('attributes["exception.stacktrace"]'),
              ...redactTargetStatements("status.message"),
            ],
          },
          // Effect OTel records exceptions as span events (`name: "exception"`),
          // so exception attributes must be scrubbed in `spanevent` context too.
          {
            context: "spanevent",
            statements: [
              ...redactTargetStatements('attributes["exception.message"]'),
              ...redactTargetStatements('attributes["exception.stacktrace"]'),
            ],
          },
        ],
        log_statements: [
          {
            context: "log",
            statements: [
              ...stripQueryStringStatements,
              ...normalizeRouteStatements,
              ...redactTargetStatements("body"),
              ...redactTargetStatements('attributes["url.path"]'),
              ...redactTargetStatements('attributes["http.route"]'),
              ...redactTargetStatements('attributes["stderr"]'),
              ...redactTargetStatements('attributes["exception.message"]'),
              ...redactTargetStatements('attributes["exception.stacktrace"]'),
            ],
          },
        ],
      },
      // Smart tail sampling: 100% of errors, 5xx, auth failures, slow traces,
      // publishing and billing; configurable percentage of fast healthy traces.
      tail_sampling: tailSamplingOf(samplePercent),
      // Keep only the collector's own drop/queue/failure/memory metrics from internal telemetry.
      "filter/collector_internal": {
        error_mode: "ignore",
        metrics: {
          metric: [
            `IsMatch(name, "^otelcol_") and not (${collectorInternalMetrics
              .map((metricName) => `name == "${metricName}"`)
              .join(" or ")})`,
          ],
        },
      },
      batch: {},
      // Axiom refuses a metrics request over 4 MiB.
      "batch/metrics": { send_batch_max_size: 8192 },
    },
    exporters,
    service: {
      extensions: ["health_check"],
      pipelines: { traces, logs, metrics },
      // Export filtered internal collector health metrics back into the local
      // OTLP receiver every 60s so dropped telemetry and exporter failures alert.
      telemetry: {
        metrics: {
          level: "detailed",
          readers: [
            {
              periodic: {
                interval: 60_000,
                exporter: {
                  otlp: {
                    protocol: "http/protobuf",
                    endpoint: "http://127.0.0.1:4318",
                  },
                },
              },
            },
          ],
        },
      },
    },
  };
};

/** The configuration file's text: JSON, which is YAML. */
export const collectorConfigText = (options: CollectorOptions): string =>
  `${JSON.stringify(collectorConfig(options), null, 2)}\n`;
