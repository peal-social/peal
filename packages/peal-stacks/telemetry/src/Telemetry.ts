import * as Axiom from "@alchemy.run/axiom";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

import { monitorsOf, watchedStage } from "./Monitors.ts";
import { sendingStages, type SendingStage, signals, type Signal, type TelemetrySettings } from "./Settings.ts";

/** A logical id from a kebab-case name (`failing-requests` to `FailingRequests`). */
const pascal = (name: string) =>
  name
    .split("-")
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join("");

/**
 * What Slack is sent of an alert: the monitor's name and whether it fires or
 * resolves, nothing of what it read. Slack keeps what it is sent outside
 * the European Union, so no value, no query and no chart goes there (the
 * same rule as Grafana's contact point, `peal-docker/config/production/grafana/alerting/telegram-slack.yaml`).
 */
export const slackMessage = {
  title: `Peal ${watchedStage}: {{.Name}}`,
  body: "{{.Action}}. Read it in Axiom.",
} as const;

/** Where alerts go: Axiom's email to Peal's address, and Slack when the deploy is given its webhook. */
export interface AlertDestinations {
  readonly slackWebhook: Option.Option<Redacted.Redacted<string>>;
}

/**
 * The Telemetry stack's program, from its settings:
 *
 * - the three datasets every stage sends to, one per signal, kept as long
 *   as the registry says within the plan's 30 days; a record names its
 *   stage in its resource (`stageAttribute`);
 * - one ingest token per stage that sends, which may write to those three
 *   datasets and do nothing else, minted only once every dataset is on
 *   the edge the settings name (else the deploy fails, and no stage sends
 *   anywhere else);
 * - the notifiers (email always, Slack with its webhook) and the three
 *   monitors on production (`Monitors.ts`).
 */
export const telemetry = (settings: TelemetrySettings, destinations: AlertDestinations) =>
  Effect.gen(function* () {
    const datasets = {} as Record<Signal, Axiom.Dataset>;
    for (const signal of signals) {
      const dataset = settings.datasets[signal];
      datasets[signal] = yield* Axiom.Dataset(pascal(signal), {
        name: dataset.name,
        kind: dataset.kind,
        description: `Peal's ${signal}, from every stage (resource attribute deployment.environment.name). Declared by the Telemetry stack.`,
        retentionDays: dataset.retentionDays,
        useRetentionPeriod: true,
      });
    }

    // Ingest on the three datasets, once their edge is the one the privacy
    // policy names: the token is the only way a stage sends, so a dataset
    // elsewhere sends nothing.
    const ingestOnly = Output.all(
      datasets.traces.edgeDeploymentUrl,
      datasets.logs.edgeDeploymentUrl,
      datasets.metrics.edgeDeploymentUrl,
      datasets.traces.name,
      datasets.logs.name,
      datasets.metrics.name,
    ).pipe(
      Output.mapEffect(([tracesEdge, logsEdge, metricsEdge, traces, logs, metrics]) =>
        [tracesEdge, logsEdge, metricsEdge].every((edge) => edge === settings.edgeUrl)
          ? Effect.succeed({
              [traces]: { ingest: ["create" as const] },
              [logs]: { ingest: ["create" as const] },
              [metrics]: { ingest: ["create" as const] },
            })
          : Effect.die(
              new Error(
                `Axiom put the datasets at ${[tracesEdge, logsEdge, metricsEdge].join(", ")}, not ${settings.edgeUrl}: no stage is given a token. The organisation's default edge must be EU Central 1.`,
              ),
            ),
      ),
    );
    const ingestTokens = {} as Record<SendingStage, Output.Output<Redacted.Redacted<string>>>;
    for (const stage of sendingStages) {
      const token = yield* Axiom.ApiToken(`${pascal(stage)}Ingest`, {
        name: `peal-${stage}-ingest`,
        description: `The ${stage} stage's collector: ingest into Peal's three datasets, nothing else.`,
        datasetCapabilities: ingestOnly,
      });
      ingestTokens[stage] = token.token;
    }

    const email = yield* Axiom.Notifier("Email", {
      name: "peal-email",
      properties: { email: { emails: [...settings.alertEmails] } },
    });
    const notifierIds = [email.id];
    if (Option.isSome(destinations.slackWebhook)) {
      const slack = yield* Axiom.Notifier("Slack", {
        name: "peal-slack",
        properties: { slack: { slackUrl: destinations.slackWebhook.value, messageTemplate: slackMessage } },
      });
      notifierIds.push(slack.id);
    }

    // Each query names its datasets by name: it waits for them.
    const named = Output.all(datasets.traces.name, datasets.logs.name, datasets.metrics.name);
    for (const monitor of monitorsOf(settings)) {
      yield* Axiom.Monitor(pascal(monitor.id), {
        name: monitor.name,
        description: monitor.description,
        type: "Threshold",
        aplQuery: named.pipe(Output.map(() => monitor.aplQuery)),
        operator: monitor.operator,
        threshold: monitor.threshold,
        intervalMinutes: monitor.intervalMinutes,
        rangeMinutes: monitor.rangeMinutes,
        triggerAfterNPositiveResults: monitor.triggerAfterNPositiveResults,
        triggerFromNRuns: monitor.triggerFromNRuns,
        alertOnNoData: monitor.alertOnNoData,
        // A chart shows what the query read; Slack must not get it.
        includeChart: false,
        notifierIds,
      });
    }

    return {
      edgeUrl: settings.edgeUrl,
      datasets: { traces: datasets.traces.name, logs: datasets.logs.name, metrics: datasets.metrics.name },
      ingestTokens,
    };
  });
