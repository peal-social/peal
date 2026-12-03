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
}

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

/** OTTL statements stripping query strings and fragments from URL attributes on traces and logs. */
const stripQueryStringStatements: ReadonlyArray<string> = [
  'delete_key(attributes, "url.query")',
  'replace_pattern(attributes["url.full"], "\\\\?.*$", "") where attributes["url.full"] != nil',
  'replace_pattern(attributes["url.full"], "#.*$", "") where attributes["url.full"] != nil',
];

export const collectorConfig = (options: CollectorOptions) => {
  if (!sendsAnywhere(options)) {
    throw new Error(
      `The ${options.stage} stage's collector has nowhere to send: no Axiom datasets and no PEAL_TELEMETRY_OTLP_ENDPOINT.`,
    );
  }
  const server = options.telemetry === "production";
  const exporters: Record<string, unknown> = {};
  const first = ["memory_limiter", "attributes/client_address", "resource/stage"];
  const traces: Pipeline = {
    receivers: ["otlp"],
    processors: [...first, "filter/untraced", "transform/query_strings", "batch"],
    exporters: [],
  };
  const logs: Pipeline = {
    receivers: ["otlp"],
    processors: [...first, "transform/query_strings", "batch"],
    exporters: [],
  };
  const metrics: Pipeline = {
    receivers: server ? ["otlp", "host_metrics"] : ["otlp"],
    processors: [...first, "batch/metrics"],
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
      // Never retain query strings or fragments (which can carry OAuth state,
      // verification tokens, or user search terms) on spans or logs.
      "transform/query_strings": {
        error_mode: "ignore",
        trace_statements: [{ context: "span", statements: [...stripQueryStringStatements] }],
        log_statements: [{ context: "log", statements: [...stripQueryStringStatements] }],
      },
      batch: {},
      // Axiom refuses a metrics request over 4 MiB.
      "batch/metrics": { send_batch_max_size: 8192 },
    },
    exporters,
    service: {
      extensions: ["health_check"],
      pipelines: { traces, logs, metrics },
      // No one scrapes the collector's own metrics any more.
      telemetry: { metrics: { level: "none" } },
    },
  };
};

/** The configuration file's text: JSON, which is YAML. */
export const collectorConfigText = (options: CollectorOptions): string =>
  `${JSON.stringify(collectorConfig(options), null, 2)}\n`;
