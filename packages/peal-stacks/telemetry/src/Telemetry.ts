import * as Axiom from "@alchemy.run/axiom";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

import { monitorsOf } from "./Monitors.ts";
import { signals, type Signal, type TelemetrySettings } from "./Settings.ts";

/** A logical id from a kebab-case name (`failing-requests` to `FailingRequests`). */
const pascal = (name: string) =>
  name
    .split("-")
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join("");

/**
 * What Slack is sent of an alert: the monitor's name (which names the
 * stage) and whether it fires or resolves, nothing of what it read. Slack
 * keeps what it is sent outside the European Union, so no value, no query
 * and no chart goes there (the same rule as Grafana's contact point,
 * `peal-docker/config/production/grafana/alerting/telegram-slack.yaml`).
 */
export const slackMessage = {
  title: "Peal: {{.Name}}",
  body: "{{.Action}}. Read it in Axiom.",
} as const;

/** A Claude Code routine's API trigger: its id (`trig_…`) and its bearer token. */
export interface ClaudeRoutine {
  readonly routineId: string;
  readonly token: Redacted.Redacted<string>;
}

/**
 * Where a stage's alerts go besides its email addresses: Slack when the
 * deploy is given the stage's webhook, and the Claude Code routine when it
 * is given the routine's trigger and the stage may wake it.
 */
export interface AlertDestinations {
  readonly slackWebhook: Option.Option<Redacted.Redacted<string>>;
  readonly claudeRoutine: Option.Option<ClaudeRoutine>;
}

/** A monitor's name at Axiom: its title and its stage, as the console lists both stages' together. */
export const monitorName = (settings: TelemetrySettings, title: string) => `${title} (${settings.stage})`;

/**
 * One stage of the Telemetry stack, from its settings:
 *
 * - its three datasets, one per signal, kept as long as the registry says;
 * - its ingest token, which may write to those three datasets and do
 *   nothing else, minted only once every dataset is on the edge the
 *   settings name (else the deploy fails, and the stage sends nowhere);
 * - its notifiers (email to the stage's addresses, Slack with its
 *   webhook, the Claude Code routine with its trigger where the stage may
 *   wake it) and its monitors (`Monitors.ts`); the routine is woken only by
 *   the monitors that leave it something to read.
 */
export const telemetry = (settings: TelemetrySettings, destinations: AlertDestinations) =>
  Effect.gen(function* () {
    const { stage } = settings;
    const datasets = {} as Record<Signal, Axiom.Dataset>;
    for (const signal of signals) {
      const dataset = settings.datasets[signal];
      datasets[signal] = yield* Axiom.Dataset(pascal(signal), {
        name: dataset.name,
        kind: dataset.kind,
        description: `Peal's ${signal}, from the ${stage} stage. Declared by the Telemetry stack.`,
        retentionDays: dataset.retentionDays,
        useRetentionPeriod: true,
      });
    }

    // Ingest on the three datasets, once their edge is the one the privacy
    // policy names: the token is the only way the stage sends, so a dataset
    // elsewhere is sent nothing.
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
                `Axiom put the ${stage} datasets at ${[tracesEdge, logsEdge, metricsEdge].join(", ")}, not ${settings.edgeUrl}: the stage is given no token. The organisation's default edge must be EU Central 1.`,
              ),
            ),
      ),
    );
    const ingest = yield* Axiom.ApiToken("Ingest", {
      name: `peal-${stage}-ingest`,
      description: `The ${stage} stage's collector: ingest into its three datasets, nothing else.`,
      datasetCapabilities: ingestOnly,
    });

    const notifierIds: Array<Output.Output<string>> = [];
    if (settings.alertEmails.length > 0) {
      const email = yield* Axiom.Notifier("Email", {
        name: `peal-${stage}-email`,
        properties: { email: { emails: [...settings.alertEmails] } },
      });
      notifierIds.push(email.id);
    }
    if (Option.isSome(destinations.slackWebhook)) {
      const slack = yield* Axiom.Notifier("Slack", {
        name: `peal-${stage}-slack`,
        properties: { slack: { slackUrl: destinations.slackWebhook.value, messageTemplate: slackMessage } },
      });
      notifierIds.push(slack.id);
    }
    // Axiom sends the routine a fixed text of its own when a monitor fires.
    const routineIds = [...notifierIds];
    if (settings.wakesRoutine && Option.isSome(destinations.claudeRoutine)) {
      const routine = yield* Axiom.Notifier("ClaudeRoutine", {
        name: `peal-${stage}-claude-routine`,
        properties: { claudeCode: { ...destinations.claudeRoutine.value } },
      });
      routineIds.push(routine.id);
    }

    // Each query names its datasets by name: it waits for them.
    const named = Output.all(datasets.traces.name, datasets.logs.name, datasets.metrics.name);
    for (const monitor of monitorsOf(settings)) {
      const text = "apl" in monitor.query ? monitor.query.apl : monitor.query.mpl;
      const waited = named.pipe(Output.map(() => text));
      const query = "apl" in monitor.query ? { aplQuery: waited } : { mplQuery: waited };
      yield* Axiom.Monitor(pascal(monitor.id), {
        name: monitorName(settings, monitor.title),
        description: monitor.description,
        type: "Threshold",
        ...query,
        operator: monitor.operator,
        threshold: monitor.threshold,
        intervalMinutes: monitor.intervalMinutes,
        rangeMinutes: monitor.rangeMinutes,
        triggerAfterNPositiveResults: monitor.triggerAfterNPositiveResults,
        triggerFromNRuns: monitor.triggerFromNRuns,
        alertOnNoData: monitor.alertOnNoData,
        // A chart shows what the query read; Slack must not get it.
        includeChart: false,
        notifierIds: monitor.wakesRoutine ? routineIds : notifierIds,
      });
    }

    return {
      edgeUrl: settings.edgeUrl,
      datasets: { traces: datasets.traces.name, logs: datasets.logs.name, metrics: datasets.metrics.name },
      ingestToken: ingest.token,
    };
  });
