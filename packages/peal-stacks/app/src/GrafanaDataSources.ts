/**
 * Grafana's data sources, linked to each other: a trace to its logs and
 * metrics, a log line to its trace, a metric's exemplar to its trace. One
 * definition, for both ways a stage gives them to Grafana (`Grafana.ts`):
 * as `Grafana.DataSource` resources where the deploying machine reaches
 * Grafana, as a provisioning file in its image elsewhere.
 */
export interface DataSourceDefinition {
  readonly uid: string;
  readonly name: string;
  readonly type: string;
  readonly url: string;
  readonly isDefault: boolean;
  readonly jsonData: Readonly<Record<string, unknown>>;
}

export const dataSources: ReadonlyArray<DataSourceDefinition> = [
  {
    uid: "prometheus",
    name: "Prometheus",
    type: "prometheus",
    url: "http://prometheus:9090",
    isDefault: true,
    jsonData: {
      httpMethod: "POST",
      exemplarTraceIdDestinations: [{ name: "traceID", datasourceUid: "tempo" }],
    },
  },
  {
    uid: "tempo",
    name: "Tempo",
    type: "tempo",
    url: "http://tempo:3200",
    isDefault: false,
    jsonData: {
      tracesToLogsV2: {
        datasourceUid: "loki",
        spanStartTimeShift: "-5m",
        spanEndTimeShift: "5m",
        filterByTraceID: true,
        tags: [{ key: "service.name", value: "service_name" }],
      },
      tracesToMetrics: {
        datasourceUid: "prometheus",
        spanStartTimeShift: "-5m",
        spanEndTimeShift: "5m",
        tags: [{ key: "service.name", value: "service" }],
      },
      serviceMap: { datasourceUid: "prometheus" },
      nodeGraph: { enabled: true },
      lokiSearch: { datasourceUid: "loki" },
      streamingEnabled: { search: true, metrics: true },
    },
  },
  {
    uid: "loki",
    name: "Loki",
    type: "loki",
    url: "http://loki:3100",
    isDefault: false,
    jsonData: {
      derivedFields: [
        {
          name: "trace_id",
          matcherType: "label",
          matcherRegex: "trace_id",
          datasourceUid: "tempo",
          // Grafana's own variable, filled when a log line is shown.
          url: "${__value.raw}",
          urlDisplayLabel: "View trace",
        },
      ],
    },
  },
];

// Grafana expands `$NAME` and `${NAME}` from its environment in a
// provisioning file: `$$` keeps a `$`.
const escapeDollars = (value: unknown): unknown => {
  if (typeof value === "string") return value.replaceAll("$", "$$$$");
  if (Array.isArray(value)) return value.map(escapeDollars);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, escapeDollars(inner)]));
  }
  return value;
};

/**
 * The same data sources as a provisioning file, read-only in Grafana's
 * screens. JSON is YAML, which Grafana reads.
 */
export const provisioningFile = (definitions: ReadonlyArray<DataSourceDefinition>) =>
  `${JSON.stringify(
    {
      apiVersion: 1,
      datasources: definitions.map((definition) => escapeDollars({ ...definition, access: "proxy", editable: false })),
    },
    null,
    2,
  )}\n`;
