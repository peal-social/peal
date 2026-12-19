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

/** Alchemy stack name of {@link TelemetryStack}; `AppStack` reads its resources by this name. */
export const TELEMETRY_STACK_NAME = "PealTelemetry";

/**
 * Axiom maps OTLP span status code 2 to the uppercase string `"ERROR"` in `otel:traces:v1`
 * (`status.code` is a string column; comparing it to an integer is an APL type error). Wrapping
 * with `column_ifexists` keeps monitor validation passing on fresh/zero-error datasets before
 * Axiom materializes `status.code`.
 */
const AXIOM_ERROR_SPAN_PREDICATE = `tostring(column_ifexists("status.code", "")) == "ERROR"`;

/**
 * Axiom keeps semantic-convention span attributes as `attributes.*` columns and moves every
 * other attribute (Alchemy Domain's `domain.*`) into the `attributes.custom` map. Bind via
 * `column_ifexists` so monitor validation passes before any custom-attribute span arrives.
 */
const AXIOM_DOMAIN_HANDLER_CUSTOM_BIND = `extend _custom = column_ifexists("attributes.custom", dynamic({}))`;

const AXIOM_DOMAIN_HANDLER_SPAN_PREDICATE = ["policy", "saga", "projection", "view"]
  .map((handler) => `isnotnull(_custom['domain.${handler}'])`)
  .join(" or ");

/**
 * Effect's OTLP logger sends `severityNumber` 17 for `Error` and 21 for `Fatal`; Axiom stores it
 * as `severity_number` in `otel:logs:v1` (`severity_text` keeps Effect's mixed-case level).
 * Wrap with `column_ifexists` so monitor validation passes on empty log datasets too.
 */
const AXIOM_ERROR_LOG_PREDICATE = `column_ifexists("severity_number", 0) >= 17`;

const serverErrorSpansAplQuery = (tracesDataset: string): string =>
  `['${tracesDataset}']\n| where ${AXIOM_ERROR_SPAN_PREDICATE}\n| summarize count() by bin_auto(_time)`;

const domainHandlerErrorsAplQuery = (tracesDataset: string): string =>
  `['${tracesDataset}']\n| ${AXIOM_DOMAIN_HANDLER_CUSTOM_BIND}\n| where ${AXIOM_DOMAIN_HANDLER_SPAN_PREDICATE}\n| where ${AXIOM_ERROR_SPAN_PREDICATE}\n| summarize count() by bin_auto(_time)`;

const errorLogsSpikeAplQuery = (logsDataset: string): string =>
  `['${logsDataset}']\n| where ${AXIOM_ERROR_LOG_PREDICATE}\n| summarize count() by bin_auto(_time)`;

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
    aplQuery: traces.name.pipe(Output.map(serverErrorSpansAplQuery)),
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
    aplQuery: traces.name.pipe(Output.map(domainHandlerErrorsAplQuery)),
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
    aplQuery: logs.name.pipe(Output.map(errorLogsSpikeAplQuery)),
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
  TELEMETRY_STACK_NAME,
  {
    providers: Axiom.providers(),
    state: pealCloudState(),
  },
  telemetryStackProgram,
);

export default TelemetryStack;
