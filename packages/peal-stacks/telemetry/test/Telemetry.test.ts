import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { retentionPeriods } from "peal-contract/data-processing";

import { monitorsOf } from "../src/Monitors.ts";
import { freePlanRetentionDays, stageField, telemetrySettings, telemetryStage } from "../src/Settings.ts";
import { slackMessage, type AlertDestinations, telemetry } from "../src/Telemetry.ts";
import { type Recorded, recordStack } from "./Recording.ts";

const euEdge = telemetrySettings.edgeUrl;
const withSlack: AlertDestinations = {
  slackWebhook: Option.some(Redacted.make("https://hooks.example.test/synthetic")),
  claudeRoutine: Option.none(),
};
const withoutSlack: AlertDestinations = { slackWebhook: Option.none(), claudeRoutine: Option.none() };
const withRoutine: AlertDestinations = {
  ...withSlack,
  claudeRoutine: Option.some({ routineId: "trig_synthetic", token: Redacted.make("synthetic-routine-token") }),
};

const record = (destinations: AlertDestinations = withSlack, edgeUrl = euEdge) =>
  recordStack(telemetry(telemetrySettings, destinations), { stack: "Telemetry", stage: telemetryStage, edgeUrl });

const byId = (recorded: ReadonlyArray<Recorded>, id: string) => recorded.find((resource) => resource.id === id);

const props = (recorded: ReadonlyArray<Recorded>, id: string): Readonly<Record<string, unknown>> => {
  const found = byId(recorded, id)?.props;
  assert.isDefined(found, id);
  return found as Readonly<Record<string, unknown>>;
};

describe("the Telemetry stack", () => {
  it.effect("makes what Axiom's free plan holds: three datasets, three monitors, and nothing it lacks", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record();
      assert.deepStrictEqual(recorded.map(({ type, id }) => `${type} ${id}`).toSorted(), [
        "Axiom.ApiToken ProductionIngest",
        "Axiom.ApiToken SandboxIngest",
        "Axiom.Dataset Logs",
        "Axiom.Dataset Metrics",
        "Axiom.Dataset Traces",
        "Axiom.Monitor ErrorLogs",
        "Axiom.Monitor FailingRequests",
        "Axiom.Monitor Silent",
        "Axiom.Notifier Email",
        "Axiom.Notifier Slack",
      ]);
    }),
  );

  it.effect("keeps each signal as long as the privacy policy says, within the plan's 30 days", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record();
      const registry = {
        Traces: retentionPeriods.traces.days,
        Logs: retentionPeriods.serverLogs.days,
        Metrics: retentionPeriods.metrics.days,
      };
      for (const [id, promised] of Object.entries(registry)) {
        const dataset = props(recorded, id);
        assert.strictEqual(dataset["useRetentionPeriod"], true);
        const kept = Number(dataset["retentionDays"]);
        // Never longer than the policy promises, never past what the plan allows.
        assert.isAtMost(kept, promised, id);
        assert.isAtMost(kept, freePlanRetentionDays, id);
        assert.strictEqual(kept, Math.min(promised, freePlanRetentionDays), id);
      }
      assert.deepInclude(props(recorded, "Traces"), { name: "peal-traces", kind: "otel:traces:v1" });
      assert.deepInclude(props(recorded, "Logs"), { name: "peal-logs", kind: "otel:logs:v1" });
      assert.deepInclude(props(recorded, "Metrics"), { name: "peal-metrics", kind: "otel:metrics:v1" });
    }),
  );

  it.effect("gives each stage a token that may only write to the three datasets", () =>
    Effect.gen(function* () {
      const { recorded, output } = yield* record();
      const ingestOnly = {
        "peal-traces": { ingest: ["create"] },
        "peal-logs": { ingest: ["create"] },
        "peal-metrics": { ingest: ["create"] },
      };
      for (const [id, name] of [
        ["SandboxIngest", "peal-sandbox-ingest"],
        ["ProductionIngest", "peal-production-ingest"],
      ] as const) {
        const token = props(recorded, id);
        assert.strictEqual(token["name"], name);
        assert.deepStrictEqual(token["datasetCapabilities"], ingestOnly);
        assert.isUndefined(token["orgCapabilities"]);
      }
      assert.deepStrictEqual(output.datasets, { traces: "peal-traces", logs: "peal-logs", metrics: "peal-metrics" });
      assert.strictEqual(output.edgeUrl, euEdge);
      assert.strictEqual(Redacted.value(output.ingestTokens.sandbox), "synthetic-SandboxIngest-token");
      assert.strictEqual(Redacted.value(output.ingestTokens.production), "synthetic-ProductionIngest-token");
    }),
  );

  it.effect("mints no token when the datasets are on another edge than the policy names", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(record(withSlack, "https://us-east-1.aws.edge.axiom.co"));
      assert.isTrue(Exit.isFailure(exit));
    }),
  );

  it.effect("sends every alert by email and to Slack, telling Slack the monitor's name and state alone", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record();
      assert.deepStrictEqual(props(recorded, "Email")["properties"], { email: { emails: ["hello@peal.social"] } });
      const slack = props(recorded, "Slack")["properties"] as { slack: { slackUrl: unknown; messageTemplate: typeof slackMessage } };
      assert.isTrue(Redacted.isRedacted(slack.slack.slackUrl));
      const template = `${slack.slack.messageTemplate.title} ${slack.slack.messageTemplate.body}`;
      for (const leak of ["{{.Value}}", "{{.Body}}", "{{.MatchedEvent}}", "{{.Groups}}", "{{.Labels}}"]) {
        assert.notInclude(template, leak);
      }
      for (const id of ["Silent", "FailingRequests", "ErrorLogs"]) {
        const monitor = props(recorded, id);
        assert.deepStrictEqual(monitor["notifierIds"], ["Email-id", "Slack-id"]);
        assert.strictEqual(monitor["includeChart"], false);
        assert.strictEqual(monitor["type"], "Threshold");
      }
    }),
  );

  it.effect("alerts by email alone when the deploy has no Slack webhook", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record(withoutSlack);
      assert.isUndefined(byId(recorded, "Slack"));
      assert.deepStrictEqual(props(recorded, "Silent")["notifierIds"], ["Email-id"]);
    }),
  );

  it.effect("wakes the Claude Code routine on failing requests and error logs, never on silence", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record(withRoutine);
      const routine = props(recorded, "ClaudeRoutine");
      assert.strictEqual(routine["name"], "peal-claude-routine");
      const { claudeCode } = routine["properties"] as { claudeCode: { routineId: string; token: unknown } };
      assert.strictEqual(claudeCode.routineId, "trig_synthetic");
      assert.isTrue(Redacted.isRedacted(claudeCode.token));
      for (const id of ["FailingRequests", "ErrorLogs"]) {
        assert.deepStrictEqual(props(recorded, id)["notifierIds"], ["Email-id", "Slack-id", "ClaudeRoutine-id"], id);
      }
      // Silence leaves the routine nothing to read: it would only wake it in vain.
      assert.deepStrictEqual(props(recorded, "Silent")["notifierIds"], ["Email-id", "Slack-id"]);
    }),
  );

  it.effect("makes no routine notifier when the deploy is given none", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record();
      assert.isUndefined(byId(recorded, "ClaudeRoutine"));
    }),
  );

  it.effect("watches production alone, and the dead man's switch alerts on silence", () =>
    Effect.gen(function* () {
      const { recorded } = yield* record();
      for (const monitor of monitorsOf(telemetrySettings)) {
        assert.include(monitor.aplQuery, `where ${stageField} == "production"`);
      }
      const silent = props(recorded, "Silent");
      assert.strictEqual(silent["alertOnNoData"], true);
      assert.strictEqual(silent["operator"], "Below");
      assert.include(String(silent["aplQuery"]), "union ['peal-traces'], ['peal-logs']");
      assert.include(String(props(recorded, "FailingRequests")["aplQuery"]), `body == "answered"`);
    }),
  );
});
