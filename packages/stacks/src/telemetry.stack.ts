import * as Axiom from "@alchemy.run/axiom";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { Stage } from "alchemy/Stage";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { optionalConfigRedacted, PEAL_EU_RESIDENCY, pealCloudState } from "./eu-config.ts";

const HttpsAlertWebhookUrlSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) => {
      const trimmed = value.trim();

      try {
        const parsed = new URL(trimmed);

        if (
          parsed.protocol !== "https:" ||
          parsed.username.length > 0 ||
          parsed.password.length > 0
        ) {
          return "AXIOM_ALERT_WEBHOOK_URL must use https:// without embedded credentials.";
        }

        return undefined;
      } catch {
        return "AXIOM_ALERT_WEBHOOK_URL must be a valid https:// URL.";
      }
    }),
  ),
);

const resolveAlertWebhookUrl = (): Config.Config<Option.Option<string>> =>
  Config.option(Config.Redacted("AXIOM_ALERT_WEBHOOK_URL")).pipe(
    Config.flatMap((maybeRaw) => {
      const trimmed = Option.map(maybeRaw, (raw) => Redacted.value(raw).trim()).pipe(
        Option.filter((value) => value.length > 0),
      );

      if (Option.isNone(trimmed)) {
        return Config.succeed(Option.none<string>());
      }

      return Config.schema(HttpsAlertWebhookUrlSchema, "AXIOM_ALERT_WEBHOOK_URL").pipe(
        Config.map((value) => Option.some(new URL(value.trim()).toString())),
      );
    }),
  );

/**
 * EU-resident Axiom OpenTelemetry datasets (`edgeDeployment: "cloud.eu-central-1.aws"`, Frankfurt),
 * scoped ingest token, baseline alert monitors, and optional webhook notifier for Peal V2 server
 * observability.
 *
 * Notice on trace attributes: Alchemy Domain emits `domain.consumer` only on metrics, never on
 * traces — trace monitors match `domain.policy`, `domain.saga`, `domain.projection`, or
 * `domain.view`.
 */
export const telemetryStackProgram = Effect.gen(function* () {
  const stage = yield* Stage;
  const alertWebhookUrl = yield* resolveAlertWebhookUrl();
  const alertWebhookSecret = yield* optionalConfigRedacted("AXIOM_ALERT_WEBHOOK_SECRET");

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

  const opsNotifier = Option.isSome(alertWebhookUrl)
    ? yield* Axiom.Notifier("OpsAlertWebhookNotifier", {
        name: `peal-${stage}-ops-webhook`,
        properties: Option.isSome(alertWebhookSecret)
          ? {
              customWebhook: {
                body: '{"title": "{{.Monitor.Name}}", "status": "{{.Action}}"}',
                headers: { "Content-Type": "application/json" },
                secretHeaders: {
                  Authorization: Redacted.make(
                    `Bearer ${Redacted.value(alertWebhookSecret.value)}`,
                  ),
                },
                url: alertWebhookUrl.value,
              },
            }
          : {
              webhook: {
                url: alertWebhookUrl.value,
              },
            },
      })
    : undefined;

  const notifierIds = opsNotifier !== undefined ? [opsNotifier.id] : undefined;

  const serverErrorSpansMonitor = yield* Axiom.Monitor("ServerErrorSpansMonitor", {
    alertOnNoData: false,
    aplQuery: traces.name.pipe(
      Output.map(
        (tracesName) =>
          `['${tracesName}']\n| where ['status.code'] == "STATUS_CODE_ERROR" or ['status.code'] == "Error" or ['status.code'] == 2\n| summarize count() by bin_auto(_time)`,
      ),
    ),
    description: `Peal ${stage} error spans exceeded 5 in 5m`,
    intervalMinutes: 5,
    name: `Peal ${stage} — High Error Span Rate`,
    ...(notifierIds !== undefined ? { notifierIds } : {}),
    operator: "Above",
    rangeMinutes: 5,
    resolvable: true,
    threshold: 5,
    type: "Threshold",
  });

  const domainHandlerErrorsMonitor = yield* Axiom.Monitor("DomainHandlerErrorsMonitor", {
    alertOnNoData: false,
    aplQuery: traces.name.pipe(
      Output.map(
        (tracesName) =>
          `['${tracesName}']\n| where (isnotnull(['attributes.domain.policy']) or isnotnull(['attributes.domain.saga']) or isnotnull(['attributes.domain.projection']) or isnotnull(['attributes.domain.view']))\n| where ['status.code'] == "STATUS_CODE_ERROR" or ['status.code'] == "Error" or ['status.code'] == 2\n| summarize count() by bin_auto(_time)`,
      ),
    ),
    description: `Peal ${stage} domain policy/saga/projection/view handler errors detected`,
    intervalMinutes: 5,
    name: `Peal ${stage} — Domain Handler Errors`,
    ...(notifierIds !== undefined ? { notifierIds } : {}),
    operator: "Above",
    rangeMinutes: 5,
    resolvable: true,
    threshold: 0,
    type: "Threshold",
  });

  const errorLogsSpikeMonitor = yield* Axiom.Monitor("ErrorLogsSpikeMonitor", {
    alertOnNoData: false,
    aplQuery: logs.name.pipe(
      Output.map(
        (logsName) =>
          `['${logsName}']\n| where severityText in ("Error", "Fatal", "ERROR", "FATAL")\n| summarize count() by bin_auto(_time)`,
      ),
    ),
    description: `Peal ${stage} error/fatal log count exceeded 10 in 5m`,
    intervalMinutes: 5,
    name: `Peal ${stage} — Error Log Spike`,
    ...(notifierIds !== undefined ? { notifierIds } : {}),
    operator: "Above",
    rangeMinutes: 5,
    resolvable: true,
    threshold: 10,
    type: "Threshold",
  });

  return {
    domainHandlerErrorsMonitorId: domainHandlerErrorsMonitor.id,
    edgeDeployment: PEAL_EU_RESIDENCY.axiomEdgeDeployment,
    errorLogsSpikeMonitorId: errorLogsSpikeMonitor.id,
    ingestTokenId: ingestToken.id,
    logsDataset: logs.name,
    metricsDataset: metrics.name,
    ...(opsNotifier !== undefined ? { opsNotifierId: opsNotifier.id } : {}),
    otelEndpoint: traces.otelEndpoint,
    otelLogsEndpoint: logs.otelLogsEndpoint,
    otelMetricsEndpoint: metrics.otelMetricsEndpoint,
    otelTracesEndpoint: traces.otelTracesEndpoint,
    serverErrorSpansMonitorId: serverErrorSpansMonitor.id,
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
