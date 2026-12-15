import * as Axiom from "@alchemy.run/axiom";
import * as Alchemy from "alchemy";
import { Stage } from "alchemy/Stage";
import * as Effect from "effect/Effect";

/**
 * Axiom OpenTelemetry datasets (traces, logs, metrics) and scoped ingest token
 * for Peal V2 server observability.
 */
export const TelemetryStack = Alchemy.Stack(
  "PealTelemetry",
  {
    providers: Axiom.providers(),
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const stage = yield* Stage;

    const traces = yield* Axiom.Dataset("TracesDataset", {
      description: `Peal ${stage} Effect OpenTelemetry spans`,
      kind: "otel:traces:v1",
      name: `peal-${stage}-traces`,
      retentionDays: 30,
      useRetentionPeriod: true,
    });

    const logs = yield* Axiom.Dataset("LogsDataset", {
      description: `Peal ${stage} structured Effect logs`,
      kind: "otel:logs:v1",
      name: `peal-${stage}-logs`,
      retentionDays: 30,
      useRetentionPeriod: true,
    });

    const metrics = yield* Axiom.Dataset("MetricsDataset", {
      description: `Peal ${stage} runtime & queue metrics`,
      kind: "otel:metrics:v1",
      name: `peal-${stage}-metrics`,
      retentionDays: 30,
      useRetentionPeriod: true,
    });

    const ingestToken = yield* Axiom.ApiToken("OtelIngestToken", {
      datasetCapabilities: {
        [`peal-${stage}-logs`]: { ingest: ["create"] },
        [`peal-${stage}-metrics`]: { ingest: ["create"] },
        [`peal-${stage}-traces`]: { ingest: ["create"] },
      },
      description: `Scoped OTEL ingest token for Peal ${stage}`,
      name: `peal-${stage}-otel-ingest`,
    });

    return {
      ingestTokenId: ingestToken.id,
      logsDataset: logs.name,
      metricsDataset: metrics.name,
      otelTracesEndpoint: traces.otelTracesEndpoint,
      stage,
      tracesDataset: traces.name,
    };
  }),
);
