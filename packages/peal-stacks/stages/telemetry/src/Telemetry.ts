import * as Axiom from "@alchemy.run/axiom";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { pealPostHogBlueprint } from "peal-stacks-providers/PostHog/PealAnalytics";
import { dashboardsOf } from "./Dashboards.ts";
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
 * and no chart goes there.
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

/** A Telegram bot and the chat it posts a stage's alerts to. */
export interface TelegramChat {
  readonly botToken: Redacted.Redacted<string>;
  readonly chatId: Redacted.Redacted<string>;
}

/**
 * Where a stage's alerts go: Slack when the deploy is given the stage's
 * webhook, Telegram when it is given the stage's bot and chat, and the
 * Claude Code routine when it is given the routine's trigger and the stage
 * may wake it. No email.
 */
export interface AlertDestinations {
  readonly slackWebhook: Option.Option<Redacted.Redacted<string>>;
  readonly telegram: Option.Option<TelegramChat>;
  readonly claudeRoutine: Option.Option<ClaudeRoutine>;
}

/**
 * What Telegram is sent of an alert, in Axiom's custom webhook template
 * (Go's text/template over the notification's fields): the monitor's name
 * (which names the stage), whether it opens or closes, and when. As for
 * Slack, no value, no query and no chart.
 */
export const telegramText = "Peal: {{.Name}}, {{.Action}} at {{.Timestamp}}. Read it in Axiom.";

/**
 * Telegram's Bot API `sendMessage`, as Axiom's custom webhook posts it.
 * Axiom has no Telegram notifier, and the Bot API takes the bot's token in
 * the URL's path, so the URL is a secret, and the body, which names the
 * chat, is kept with it.
 */
export const telegramWebhook = (chat: TelegramChat) => ({
  url: Redacted.make(`https://api.telegram.org/bot${Redacted.value(chat.botToken)}/sendMessage`),
  headers: { "Content-Type": "application/json" },
  body: Redacted.make(
    `{"chat_id": ${JSON.stringify(Redacted.value(chat.chatId))}, "text": ${JSON.stringify(telegramText)}}`,
  ),
});

/**
 * Axiom's schema types a custom webhook's `url` and `body` as plain
 * strings, though the client unwraps every `Redacted` input before it
 * sends a request (distilled's `unwrapRedactedDeep`). Kept `Redacted`, the
 * bot's token never reaches the plan's output, and the stack's state keeps
 * these props encrypted as its other secrets.
 */
const customWebhookOf = (chat: TelegramChat) => {
  const webhook = telegramWebhook(chat);
  // SAFETY: see above; the request is sent with the unwrapped strings.
  return webhook as unknown as {
    readonly url: string;
    readonly headers: Record<string, string>;
    readonly body: string;
  };
};

/** A monitor's name at Axiom: its title and its stage, as the console lists both stages' together. */
export const monitorName = (settings: TelemetrySettings, title: string) =>
  `${title} (${settings.stage})`;

/**
 * One stage of the Telemetry stack, from its settings:
 *
 * - its three datasets, one per signal, kept as long as the registry says;
 * - its ingest token, which may write to those three datasets and do
 *   nothing else, minted only once every dataset is on the edge the
 *   settings name (else the deploy fails, and the stage sends nowhere);
 * - its notifiers (Slack with its webhook, Telegram with its bot and
 *   chat, the Claude Code routine with its trigger where the stage may
 *   wake it; no email) and its monitors (`Monitors.ts`); the routine is woken only by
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
    if (Option.isSome(destinations.slackWebhook)) {
      const slack = yield* Axiom.Notifier("Slack", {
        name: `peal-${stage}-slack`,
        properties: {
          slack: { slackUrl: destinations.slackWebhook.value, messageTemplate: slackMessage },
        },
      });
      notifierIds.push(slack.id);
    }
    if (Option.isSome(destinations.telegram)) {
      const telegram = yield* Axiom.Notifier("Telegram", {
        name: `peal-${stage}-telegram`,
        properties: { customWebhook: customWebhookOf(destinations.telegram.value) },
      });
      notifierIds.push(telegram.id);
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

    for (const dashboard of dashboardsOf(settings)) {
      const document = named.pipe(
        Output.map((): Axiom.DashboardProps["dashboard"] => ({
          name: dashboard.name,
          owner: "",
          description: dashboard.description,
          charts: [...dashboard.charts],
          layout: [...dashboard.layout],
          refreshTime: 60,
          schemaVersion: 2,
          timeWindowStart: "qr-now-24h",
          timeWindowEnd: "qr-now",
        })),
      );
      yield* Axiom.Dashboard(dashboard.id, { dashboard: document });
    }

    if (settings.posthog !== undefined) {
      yield* pealPostHogBlueprint({
        stage,
        ...settings.posthog,
      });
    }

    return {
      edgeUrl: settings.edgeUrl,
      datasets: {
        traces: datasets.traces.name,
        logs: datasets.logs.name,
        metrics: datasets.metrics.name,
      },
      ingestToken: ingest.token,
    };
  });
