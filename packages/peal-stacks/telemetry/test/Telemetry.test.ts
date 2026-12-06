import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { retentionPeriods } from "peal-contract/data-processing";
import {
  pealDashboardSpecs,
  pealInternalCohortSpec,
  pealProjectPrivacySettings,
} from "peal-stacks-providers/PostHog/PealAnalytics";
import { dashboardsOf, mplQueryPackOf } from "../src/Dashboards.ts";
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

const pascal = (name: string) =>
  name
    .split("-")
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join("");

const productionMonitors = monitorsOf(telemetrySettings.production);
const monitorIds = productionMonitors.map((m) => pascal(m.id));
const investigated = productionMonitors.filter((m) => m.wakesRoutine).map((m) => pascal(m.id));
const dashboardIds = dashboardsOf(telemetrySettings.production).map((d) => d.id);
const postHogProductionSpecs = pealDashboardSpecs("production");
const postHogProductionIds = [
  "PostHog.ProjectSettings ProjectSettings-production",
  `PostHog.Cohort ${pealInternalCohortSpec.id}-production`,
  ...postHogProductionSpecs.map((d) => `PostHog.Dashboard ${d.id}-production`),
  ...postHogProductionSpecs.flatMap((d) =>
    d.insights.map((insight) => `PostHog.Insight ${d.id}-${insight.id}-production`),
  ),
];

describe("the Telemetry stack", () => {
  it.effect(
    "has a stage per stage that sends, each making its own datasets, token, notifiers, monitors and dashboards",
    () =>
      Effect.gen(function* () {
        assert.deepStrictEqual(telemetryStages, ["sandbox", "production"]);
        assert.strictEqual(dashboardIds.length, 9);
        const production = yield* record("production", withRoutine);
        assert.deepStrictEqual(
          production.recorded.map(({ type, id }) => `${type} ${id}`).toSorted(),
          [
            "Axiom.ApiToken Ingest",
            ...dashboardIds.map((id) => `Axiom.Dashboard ${id}`),
            "Axiom.Dataset Logs",
            "Axiom.Dataset Metrics",
            "Axiom.Dataset Traces",
            ...monitorIds.map((id) => `Axiom.Monitor ${id}`),
            "Axiom.Notifier ClaudeRoutine",
            "Axiom.Notifier Slack",
            "Axiom.Notifier Telegram",
            ...postHogProductionIds,
          ].toSorted(),
        );
        const sandbox = yield* record("sandbox", withRoutine);
        assert.deepStrictEqual(
          sandbox.recorded.map(({ type, id }) => `${type} ${id}`).toSorted(),
          [
            "Axiom.ApiToken Ingest",
            ...dashboardIds.map((id) => `Axiom.Dashboard ${id}`),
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
          const other = stage === "sandbox" ? "production" : "sandbox";
          assert.notInclude(query, `peal-${other}-`, id);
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

  it("names its monitors after the stage with structured runbook descriptions", () => {
    const monitors = monitorsOf(telemetrySettings.production);
    assert.strictEqual(new Set(monitors.map((monitor) => monitor.id)).size, monitors.length);
    assert.strictEqual(
      monitorName(telemetrySettings.sandbox, "Publishing lag exceeds 2m SLO"),
      "Publishing lag exceeds 2m SLO (sandbox)",
    );
    for (const monitor of monitors) {
      assert.match(monitor.description, /^(Critical|Warning)\. .+ Action: .+ Query: /u, monitor.id);
    }
  });

  it.effect("declares all 9 Axiom dashboards with valid v2 schema and stage-scoped queries", () =>
    Effect.gen(function* () {
      for (const stage of telemetryStages) {
        const { recorded } = yield* record(stage);
        const other = stage === "sandbox" ? "production" : "sandbox";
        for (const id of dashboardIds) {
          const doc = props(recorded, id)["dashboard"] as {
            readonly name: string;
            readonly owner: string;
            readonly schemaVersion: number;
            readonly timeWindowStart: string;
            readonly timeWindowEnd: string;
            readonly charts: ReadonlyArray<{ readonly id: string; readonly type: string }>;
            readonly layout: ReadonlyArray<{ readonly i: string }>;
          };
          assert.include(doc.name, `(${stage})`, id);
          assert.strictEqual(doc.owner, "", id);
          assert.strictEqual(doc.schemaVersion, 2, id);
          assert.strictEqual(doc.timeWindowStart, "qr-now-24h", id);
          assert.strictEqual(doc.timeWindowEnd, "qr-now", id);
          assert.deepStrictEqual(
            doc.layout.map((cell) => cell.i),
            doc.charts.map((chart) => chart.id),
            id,
          );
          assert.notInclude(JSON.stringify(doc), `peal-${other}-`, id);
        }
        const pack = mplQueryPackOf(telemetrySettings[stage]);
        assert.isAtLeast(pack.length, 8);
        for (const entry of pack) {
          assert.include(entry.mpl, `\`peal-${stage}-metrics\`:`, entry.id);
          assert.notInclude(entry.mpl, `peal-${other}-`, entry.id);
        }
      }
    }),
  );

  it.effect("enforces SLO burn rates, restart-safe cron checks, and ingest budget guardrails", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record("production");
      const silent = props(recorded, "Silent");
      assert.strictEqual(silent["alertOnNoData"], true);
      assert.strictEqual(silent["operator"], "Below");
      assert.include(
        String(silent["aplQuery"]),
        "union ['peal-production-traces'], ['peal-production-logs']",
      );

      // Fast & slow API availability burn-rate alerts run on metrics, never sampled spans or logs.
      const failing = props(recorded, "FailingRequests");
      assert.include(String(failing["mplQuery"]), "`peal.http.requests`");
      assert.deepInclude(failing, {
        operator: "AboveOrEqual",
        threshold: 0.02,
        triggerAfterNPositiveResults: 3,
      });

      const slowBurn = props(recorded, "ApiAvailabilitySlowBurn");
      assert.include(String(slowBurn["mplQuery"]), "`peal.http.requests`");
      assert.deepInclude(slowBurn, { operator: "AboveOrEqual", threshold: 0.006 });

      // Publishing p95 lag SLO tightened to 2 minutes (120,000 ms).
      const stalled = props(recorded, "PublishingStalled");
      assert.include(String(stalled["mplQuery"]), "interpolate_cumulative_histogram(rate, 0.95)");
      assert.include(String(stalled["mplQuery"]), `in ["${publishingConsumers.join('", "')}"]`);
      assert.deepInclude(stalled, { operator: "Above", threshold: 120_000 });

      // Crons use restart-safe `peal.cron.runs` counts instead of brittle `offset -2h`/`-26h`.
      const crons = String(props(recorded, "CronsStopped")["mplQuery"]);
      assert.include(crons, "`peal.cron.runs`");
      assert.include(crons, `not (cron in ["${dailyCrons.join('", "')}"])`);
      assert.notInclude(crons, "offset -2h");

      const daily = String(props(recorded, "DailyCronsStopped")["mplQuery"]);
      assert.include(daily, "`peal.cron.runs`");
      assert.notInclude(daily, "offset -26h");

      // Ingest budget guardrails at 60% (83 MB/h) and 80% (111 MB/h) of the $25/mo cap.
      assert.deepInclude(props(recorded, "IngestBudget60pct"), {
        operator: "Above",
        threshold: 83,
      });
      assert.deepInclude(props(recorded, "IngestBudget80pct"), {
        operator: "Above",
        threshold: 111,
      });

      assert.deepInclude(props(recorded, "ProductAnalyticsInvalid"), {
        operator: "Above",
        threshold: 0,
      });
      assert.deepInclude(props(recorded, "ProductAnalyticsCorrelationMissing"), {
        operator: "Above",
        threshold: 10,
      });
      assert.deepInclude(props(recorded, "PosthogRelay5xx"), {
        operator: "Above",
        threshold: 5,
      });
      assert.deepInclude(props(recorded, "BillingWebhooksFailing"), {
        operator: "Above",
        threshold: 3,
      });
      assert.deepInclude(props(recorded, "BillingMeteringFailing"), {
        operator: "Above",
        threshold: 0,
      });

      assert.strictEqual(props(recorded, "BackupsUnreported")["alertOnNoData"], true);
      assert.deepInclude(props(recorded, "DiskAlmostFull"), { operator: "Below", threshold: 0.1 });
      assert.deepInclude(props(recorded, "MemoryLow"), {
        operator: "Below",
        threshold: 0.1,
        triggerFromNRuns: 3,
      });

      // Every `map increase` monitor aligns to its own `rangeMinutes` window (never a mismatched `align to <N>m using sum`).
      for (const monitor of productionMonitors) {
        if (!("mpl" in monitor.query)) continue;
        const mpl = Array.isArray(monitor.query.mpl)
          ? monitor.query.mpl.join("\n")
          : monitor.query.mpl;
        if (!mpl.includes("map increase")) continue;
        const match = /align to (?<mins>\d+)m using sum/u.exec(mpl);
        if (match?.groups?.["mins"] !== undefined) {
          assert.strictEqual(
            Number(match.groups["mins"]),
            monitor.rangeMinutes,
            `${monitor.id}: align to ${match.groups["mins"]}m mismatches rangeMinutes=${monitor.rangeMinutes}`,
          );
        }
      }
    }),
  );

  it.effect(
    "manages PostHog EU privacy settings, cohort, dashboards, and insights on production",
    () =>
      Effect.gen(function* () {
        const { recorded } = yield* record("production", withRoutine);
        assert.deepStrictEqual(props(recorded, "ProjectSettings-production"), {
          organizationId: "01a1eec5-f8d2-0000-6967-d35718ce6887",
          projectId: 356475,
          settings: pealProjectPrivacySettings("production"),
        });
        const postHogDashboards = recorded.filter((r) => r.type === "PostHog.Dashboard");
        const postHogInsights = recorded.filter((r) => r.type === "PostHog.Insight");
        assert.strictEqual(postHogDashboards.length, 4);
        assert.strictEqual(postHogInsights.length, 8);
      }),
  );
});
