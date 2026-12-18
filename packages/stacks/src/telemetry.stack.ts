import * as Axiom from "@alchemy.run/axiom";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { Stage } from "alchemy/Stage";
import * as Effect from "effect/Effect";
import { PEAL_EU_RESIDENCY, pealCloudState } from "./eu-config.ts";

/**
 * EU-resident Axiom OpenTelemetry datasets (`edgeDeployment: "cloud.eu-central-1.aws"`, Frankfurt)
 * and scoped ingest token for Peal V2 server observability.
 */
export const telemetryStackProgram = Effect.gen(function* () {
  const stage = yield* Stage;

  const traces = yield* Axiom.Dataset("TracesDataset", {
    description: `Peal ${stage} Effect OpenTelemetry spans (EU Frankfurt)`,
    edgeDeployment: PEAL_EU_RESIDENCY.axiomEdgeDeployment,
    kind: "otel:traces:v1",
    name: `peal-${stage}-traces`,
    retentionDays: 30,
    useRetentionPeriod: true,
  });

  const logs = yield* Axiom.Dataset("LogsDataset", {
    description: `Peal ${stage} structured Effect logs (EU Frankfurt)`,
    edgeDeployment: PEAL_EU_RESIDENCY.axiomEdgeDeployment,
    kind: "otel:logs:v1",
    name: `peal-${stage}-logs`,
    retentionDays: 30,
    useRetentionPeriod: true,
  });

  const metrics = yield* Axiom.Dataset("MetricsDataset", {
    description: `Peal ${stage} runtime & queue metrics (EU Frankfurt)`,
    edgeDeployment: PEAL_EU_RESIDENCY.axiomEdgeDeployment,
    kind: "otel:metrics:v1",
    name: `peal-${stage}-metrics`,
    retentionDays: 30,
    useRetentionPeriod: true,
  });

  // Reference dataset Outputs so Alchemy enforces dataset -> ApiToken DAG ordering.
  const datasetCapabilities = Output.all(logs.name, metrics.name, traces.name).pipe(
    Output.map(([logsName, metricsName, tracesName]) => ({
      [logsName]: { ingest: ["create"] },
      [metricsName]: { ingest: ["create"] },
      [tracesName]: { ingest: ["create"] },
    })),
  );

  const ingestToken = yield* Axiom.ApiToken("OtelIngestToken", {
    datasetCapabilities,
    description: `Scoped OTEL ingest token for Peal ${stage}`,
    name: `peal-${stage}-otel-ingest`,
  });

  return {
    edgeDeployment: PEAL_EU_RESIDENCY.axiomEdgeDeployment,
    ingestTokenId: ingestToken.id,
    logsDataset: logs.name,
    metricsDataset: metrics.name,
    otelTracesEndpoint: traces.otelTracesEndpoint,
    stage,
    tracesDataset: traces.name,
  };
});

export const TelemetryStack = Alchemy.Stack(
  "PealTelemetry",
  {
    providers: Axiom.providers(),
    state: pealCloudState(),
  },
  telemetryStackProgram,
);

export default TelemetryStack;
