import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { retentionPeriods } from "peal-contract/data-processing";
import { dailyCrons, monitorsOf, publishingConsumers } from "../src/Monitors.ts";
import { type TelemetryStage, telemetrySettings, telemetryStages } from "../src/Settings.ts";
import {
  type AlertDestinations,
  monitorName,
  slackMessage,
  telegramText,
  telemetry,
} from "../src/Telemetry.ts";
import { type Recorded, recordStack } from "./Recording.ts";

const euEdge = "https://eu-central-1.aws.edge.axiom.co";
const routine = Option.some({
  routineId: "trig_synthetic",
  token: Redacted.make("synthetic-routine-token"),
});
const syntheticBotToken = "synthetic-bot-token";
const withSlack: AlertDestinations = {
  slackWebhook: Option.some(Redacted.make("https://hooks.example.test/synthetic")),
  telegram: Option.some({
    botToken: Redacted.make(syntheticBotToken),
    chatId: Redacted.make("-100synthetic"),
  }),
  claudeRoutine: Option.none(),
};
const withoutSlack: AlertDestinations = { ...withSlack, slackWebhook: Option.none() };
const withoutAny: AlertDestinations = {
  slackWebhook: Option.none(),
  telegram: Option.none(),
  claudeRoutine: Option.none(),
};
const withRoutine: AlertDestinations = { ...withSlack, claudeRoutine: routine };

const record = (
  stage: TelemetryStage,
  destinations: AlertDestinations = withSlack,
  edgeUrl = euEdge,
) =>
  recordStack(telemetry(telemetrySettings[stage], destinations), {
    stack: "Telemetry",
    stage,
    edgeUrl,
  });

const byId = (recorded: ReadonlyArray<Recorded>, id: string) =>
  recorded.find((resource) => resource.id === id);

const props = (
  recorded: ReadonlyArray<Recorded>,
  id: string,
): Readonly<Record<string, unknown>> => {
  const found = byId(recorded, id)?.props;
  assert.isDefined(found, id);
  return found as Readonly<Record<string, unknown>>;
};

/** The monitors' logical ids, as the program names them. */
const monitorIds = [
  "Silent",
  "FailingRequests",
  "ErrorLogs",
  "PublishingStalled",
  "PublishingRunsFailing",
  "CronsStopped",
  "DailyCronsStopped",
  "DiskAlmostFull",
  "MemoryLow",
  "RaidDegraded",
  "DiskFailing",
  "BackupStale",
  "BackupsUnreported",
  "BackupFailed",
];

/** The monitors whose alert wakes the routine in production: failures that leave something to read. */
const investigated = [
  "FailingRequests",
  "ErrorLogs",
  "PublishingStalled",
  "PublishingRunsFailing",
  "CronsStopped",
  "DailyCronsStopped",
];

describe("the Telemetry stack", () => {
  it.effect(
    "has a stage per stage that sends, each making its own datasets, token, notifiers and monitors",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(telemetryStages, ["sandbox", "production"]);
        const production = yield* record("production", withRoutine);
        assert.deepStrictEqual(
          production.recorded.map(({ type, id }) => `${type} ${id}`).toSorted(),
          [
            "Axiom.ApiToken Ingest",
            "Axiom.Dataset Logs",
            "Axiom.Dataset Metrics",
            "Axiom.Dataset Traces",
            ...monitorIds.map((id) => `Axiom.Monitor ${id}`),
            "Axiom.Notifier ClaudeRoutine",
            "Axiom.Notifier Slack",
            "Axiom.Notifier Telegram",
          ].toSorted(),
        );
        const sandbox = yield* record("sandbox", withRoutine);
        assert.deepStrictEqual(
          sandbox.recorded.map(({ type, id }) => `${type} ${id}`).toSorted(),
          [
            "Axiom.ApiToken Ingest",
            "Axiom.Dataset Logs",
            "Axiom.Dataset Metrics",
            "Axiom.Dataset Traces",
            ...monitorIds.map((id) => `Axiom.Monitor ${id}`),
            "Axiom.Notifier Slack",
            "Axiom.Notifier Telegram",
          ].toSorted(),
        );
      }),
  );

  it.effect("names each stage's datasets after it, kept as long as the privacy policy says", () =>
    Effect.gen(function* () {
      for (const stage of telemetryStages) {
        const { recorded } = yield* record(stage);
        const registry = {
          Traces: retentionPeriods.traces.days,
          Logs: retentionPeriods.serverLogs.days,
          Metrics: retentionPeriods.metrics.days,
        };
        for (const [id, promised] of Object.entries(registry)) {
          const dataset = props(recorded, id);
          assert.strictEqual(dataset["useRetentionPeriod"], true);
          // Never longer than the policy promises.
          assert.strictEqual(dataset["retentionDays"], promised, `${stage} ${id}`);
        }
        assert.deepInclude(props(recorded, "Traces"), {
          name: `peal-${stage}-traces`,
          kind: "otel:traces:v1",
        });
        assert.deepInclude(props(recorded, "Logs"), {
          name: `peal-${stage}-logs`,
          kind: "otel:logs:v1",
        });
        assert.deepInclude(props(recorded, "Metrics"), {
          name: `peal-${stage}-metrics`,
          kind: "otel:metrics:v1",
        });
      }
    }),
  );

  it.effect("gives each stage a token that may only write to its own three datasets", () =>
    Effect.gen(function* () {
      for (const stage of telemetryStages) {
        const { recorded, output } = yield* record(stage);
        const token = props(recorded, "Ingest");
        assert.strictEqual(token["name"], `peal-${stage}-ingest`);
        assert.deepStrictEqual(token["datasetCapabilities"], {
          [`peal-${stage}-traces`]: { ingest: ["create"] },
          [`peal-${stage}-logs`]: { ingest: ["create"] },
          [`peal-${stage}-metrics`]: { ingest: ["create"] },
        });
        assert.isUndefined(token["orgCapabilities"]);
        assert.deepStrictEqual(output.datasets, {
          traces: `peal-${stage}-traces`,
          logs: `peal-${stage}-logs`,
          metrics: `peal-${stage}-metrics`,
        });
        assert.strictEqual(output.edgeUrl, euEdge);
        assert.strictEqual(Redacted.value(output.ingestToken), "synthetic-Ingest-token");
      }
    }),
  );

  it.effect("mints no token when the datasets are on another edge than the policy names", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(
        record("production", withSlack, "https://us-east-1.aws.edge.axiom.co"),
      );
      assert.isTrue(Exit.isFailure(exit));
    }),
  );

  it.effect(
    "alerts each stage to Slack and Telegram with the monitor's name and state alone, never by email",
    () =>
      Effect.gen(function* () {
        for (const stage of telemetryStages) {
          const { recorded } = yield* record(stage);
          assert.isUndefined(byId(recorded, "Email"), stage);
          assert.isFalse(
            recorded.some((resource) => JSON.stringify(resource.props).includes('"email"')),
            stage,
          );
          const slack = props(recorded, "Slack");
          assert.strictEqual(slack["name"], `peal-${stage}-slack`);
          const properties = slack["properties"] as {
            slack: { slackUrl: unknown; messageTemplate: typeof slackMessage };
          };
          assert.isTrue(Redacted.isRedacted(properties.slack.slackUrl));
          const templates = `${properties.slack.messageTemplate.title} ${properties.slack.messageTemplate.body} ${telegramText}`;
          for (const leak of [
            "{{.Value}}",
            "{{.Body}}",
            "{{.MatchedEvent}}",
            "{{.Group",
            "{{.Labels}}",
            "{{.Query",
          ]) {
            assert.notInclude(templates, leak);
          }
          for (const id of monitorIds) {
            const monitor = props(recorded, id);
            assert.includeMembers(
              monitor["notifierIds"] as Array<string>,
              ["Slack-id", "Telegram-id"],
              id,
            );
            assert.strictEqual(monitor["includeChart"], false);
            assert.strictEqual(monitor["type"], "Threshold");
            assert.include(String(monitor["name"]), `(${stage})`);
          }
        }
      }),
  );

  it.effect(
    "posts to Telegram's Bot API with the URL, which holds the bot's token, and the body kept Redacted",
    () =>
      Effect.gen(function* () {
        const { recorded } = yield* record("production");
        const telegram = props(recorded, "Telegram");
        assert.strictEqual(telegram["name"], "peal-production-telegram");
        const { customWebhook } = telegram["properties"] as {
          customWebhook: { url: unknown; body: unknown; headers: Readonly<Record<string, string>> };
        };
        assert.isTrue(Redacted.isRedacted(customWebhook.url));
        assert.isTrue(Redacted.isRedacted(customWebhook.body));
        assert.strictEqual(
          Redacted.value(customWebhook.url as Redacted.Redacted<string>),
          `https://api.telegram.org/bot${syntheticBotToken}/sendMessage`,
        );
        assert.deepStrictEqual(
          JSON.parse(Redacted.value(customWebhook.body as Redacted.Redacted<string>)),
          {
            chat_id: "-100synthetic",
            text: telegramText,
          },
        );
        assert.deepStrictEqual(customWebhook.headers, { "Content-Type": "application/json" });
        // Shown as a plan shows it, the token appears nowhere.
        assert.notInclude(JSON.stringify(telegram), syntheticBotToken);
      }),
  );

  it.effect("never wakes the routine from the sandbox", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record("sandbox", withRoutine);
      assert.isUndefined(byId(recorded, "ClaudeRoutine"));
      for (const id of monitorIds) {
        assert.deepStrictEqual(props(recorded, id)["notifierIds"], ["Slack-id", "Telegram-id"], id);
      }
    }),
  );

  it.effect("makes only the notifiers the deploy is given", () =>
    Effect.gen(function* () {
      const withoutSlackRecord = yield* record("production", withoutSlack);
      assert.isUndefined(byId(withoutSlackRecord.recorded, "Slack"));
      assert.deepStrictEqual(props(withoutSlackRecord.recorded, "Silent")["notifierIds"], [
        "Telegram-id",
      ]);
      const bare = yield* record("sandbox", withoutAny);
      assert.isUndefined(byId(bare.recorded, "Telegram"));
      assert.deepStrictEqual(props(bare.recorded, "Silent")["notifierIds"], []);
    }),
  );

  it.effect(
    "wakes production's routine on failures that leave something to read, never on silence, capacity or backups",
    () =>
      Effect.gen(function* () {
        const { recorded } = yield* record("production", withRoutine);
        const notifier = props(recorded, "ClaudeRoutine");
        assert.strictEqual(notifier["name"], "peal-production-claude-routine");
        const { claudeCode } = notifier["properties"] as {
          claudeCode: { routineId: string; token: unknown };
        };
        assert.strictEqual(claudeCode.routineId, "trig_synthetic");
        assert.isTrue(Redacted.isRedacted(claudeCode.token));
        for (const id of monitorIds) {
          const expected = investigated.includes(id)
            ? ["Slack-id", "Telegram-id", "ClaudeRoutine-id"]
            : ["Slack-id", "Telegram-id"];
          assert.deepStrictEqual(props(recorded, id)["notifierIds"], expected, id);
        }
      }),
  );

  it.effect("makes no routine notifier when the deploy is given none", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record("production");
      assert.isUndefined(byId(recorded, "ClaudeRoutine"));
    }),
  );

  it.effect("reads each stage's own datasets, logs in APL and metrics in MPL", () =>
    Effect.gen(function* () {
      for (const stage of telemetryStages) {
        const { recorded } = yield* record(stage);
        for (const id of monitorIds) {
          const monitor = props(recorded, id);
          const query = String(monitor["aplQuery"] ?? monitor["mplQuery"]);
          assert.match(query, new RegExp(`peal-${stage}-(traces|logs|metrics)`), id);
          // Never another stage's.
          const other = stage === "sandbox" ? "production" : "sandbox";
          assert.notInclude(query, `peal-${other}-`, id);
          // Exactly one language per monitor: APL on events, MPL on the metrics dataset.
          assert.isTrue(
            (monitor["aplQuery"] === undefined) !== (monitor["mplQuery"] === undefined),
            id,
          );
          if (monitor["mplQuery"] !== undefined)
            assert.include(query, `\`peal-${stage}-metrics\`:`, id);
        }
      }
    }),
  );

  it("names its monitors after the stage, each one once", () => {
    const monitors = monitorsOf(telemetrySettings.production);
    assert.strictEqual(new Set(monitors.map((monitor) => monitor.id)).size, monitors.length);
    assert.strictEqual(
      monitorName(telemetrySettings.sandbox, "Publishing is late"),
      "Publishing is late (sandbox)",
    );
    for (const monitor of monitors)
      assert.match(monitor.description, /^(Critical|Warning)\. /u, monitor.id);
  });

  it.effect("keeps the thresholds and waits the Grafana rules had", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record("production");
      const silent = props(recorded, "Silent");
      assert.strictEqual(silent["alertOnNoData"], true);
      assert.strictEqual(silent["operator"], "Below");
      assert.include(
        String(silent["aplQuery"]),
        "union ['peal-production-traces'], ['peal-production-logs']",
      );

      const failing = props(recorded, "FailingRequests");
      assert.include(String(failing["aplQuery"]), `body == "answered"`);
      assert.include(
        String(failing["aplQuery"]),
        "min_of(todouble(failed), 100.0 * failed / total)",
      );
      assert.deepInclude(failing, {
        operator: "AboveOrEqual",
        threshold: 5,
        triggerAfterNPositiveResults: 5,
      });

      const stalled = props(recorded, "PublishingStalled");
      assert.include(String(stalled["mplQuery"]), "interpolate_cumulative_histogram(rate, 0.95)");
      assert.include(String(stalled["mplQuery"]), `in ["${publishingConsumers.join('", "')}"]`);
      assert.deepInclude(stalled, { operator: "Above", threshold: 300_000 });

      const crons = String(props(recorded, "CronsStopped")["mplQuery"]);
      assert.include(crons, `where not (cron in ["${dailyCrons.join('", "')}"])`);
      assert.include(crons, "offset -2h");
      assert.include(String(props(recorded, "DailyCronsStopped")["mplQuery"]), "offset -26h");
      assert.include(String(props(recorded, "BackupStale")["mplQuery"]), "offset -25h");
      assert.strictEqual(props(recorded, "BackupsUnreported")["alertOnNoData"], true);
      assert.deepInclude(props(recorded, "DiskAlmostFull"), { operator: "Below", threshold: 0.1 });
      assert.deepInclude(props(recorded, "MemoryLow"), {
        operator: "Below",
        threshold: 0.1,
        triggerFromNRuns: 3,
      });
    }),
  );
});
