import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { member } from "peal-domain-shared/Actor";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AdRuleId } from "../src/AdRule/AdRule.id.ts";
import type { AdRuleSpec } from "../src/AdRule/AdRuleSpec.ts";
import { AdRuleStore, MemoryAdRuleStore } from "../src/AdRule/AdRuleStore.ts";
import { backtestAdRule, runDueAdRules, undoAdRuleActivity } from "../src/AdRuleEngine.ts";
import { MemoryApprovalStore } from "../src/Approval/ApprovalStore.ts";
import { AutomationIndex, MemoryAutomationIndex } from "../src/Automation/AutomationIndex.ts";
import { Automations, AutomationsHandlers } from "../src/Automations.model.ts";
import { InternalApi } from "../src/InternalApi.api.ts";
import { MemberApi } from "../src/MemberApi.api.ts";
import { Actions, type NotifyRequest } from "../src/Ports/Actions.ts";
import {
  type AdObjectMetrics,
  AdsActions,
  type HistoricalInsightPoint,
} from "../src/Ports/AdsActions.ts";
import { MemoryContacts } from "../src/Ports/Contacts.ts";
import { Metering } from "../src/Ports/Metering.ts";
import { Triggers } from "../src/Ports/Triggers.ts";
import { MemoryRunStore } from "../src/Run/RunStore.ts";
import { MemorySequenceStore } from "../src/Sequence/SequenceStore.ts";
import { MemoryTemplateStore } from "../src/Template/TemplateStore.ts";
import { MemoryWorkflowStore } from "../src/Workflow/WorkflowStore.ts";

const ws = WorkspaceId.make("ws-adrules-1");
const user = UserId.make("user-owner");
const now = DateTime.makeUnsafe("2026-12-05T14:00:00Z");

const makeLayer = (opts: {
  readonly objects?: ReadonlyArray<AdObjectMetrics>;
  readonly history?: ReadonlyArray<HistoricalInsightPoint>;
  readonly applied?: Array<{
    readonly objectId: string;
    readonly action: string;
    readonly newBudgetAmount?: number;
  }>;
  readonly undone?: Array<{
    readonly objectId: string;
    readonly restoredStatus: string;
    readonly restoredBudget: number | null;
  }>;
  readonly notifications?: Array<NotifyRequest>;
}) => {
  const actor = member(
    ws,
    ["automations:read", "automations:manage", "automations:controls"],
    user,
  );
  const stores = Layer.mergeAll(
    MemoryAutomationIndex,
    MemorySequenceStore,
    MemoryWorkflowStore,
    MemoryAdRuleStore,
    MemoryApprovalStore,
    MemoryTemplateStore,
    MemoryRunStore,
    MemoryContacts,
  );
  const middleware = Layer.mergeAll(
    Layer.succeed(Session, (effect) => Effect.provideService(effect, CurrentActor, actor)),
    Layer.succeed(Audited, (effect) => effect),
  );
  const ports = Layer.mergeAll(
    Layer.succeed(
      Actions,
      Actions.of({
        sendNotification: (req) =>
          Effect.sync(() => {
            opts.notifications?.push(req);
            return { delivered: true };
          }),
        callWebhook: () => Effect.succeed({ status: 200 }),
        sendMessage: ({ runId }) => Effect.succeed({ messageId: `m:${runId}` }),
        replyToComment: ({ runId }) => Effect.succeed({ replyId: `r:${runId}` }),
        handoffConversation: () => Effect.succeed({ handedOff: true }),
        runAiStep: ({ prompt }) => Effect.succeed({ output: prompt }),
      }),
    ),
    Layer.succeed(
      Triggers,
      Triggers.of({
        listCandidatePosts: () => Effect.succeed([]),
        hasCommentAutomationPriority: () => Effect.succeed(false),
        recentSampleFacts: () => Effect.succeed(null),
      }),
    ),
    Layer.succeed(
      AdsActions,
      AdsActions.of({
        boostPost: ({ idempotencyKey, budgetAmount }) =>
          Effect.succeed({ boostId: `boost:${idempotencyKey}`, committed: budgetAmount }),
        listAdObjects: () => Effect.succeed(opts.objects ?? []),
        applyAdRuleAction: ({ objectId, action, newBudgetAmount }) =>
          Effect.sync(() => {
            opts.applied?.push({
              objectId,
              action,
              ...(newBudgetAmount === undefined ? {} : { newBudgetAmount }),
            });
            const found = opts.objects?.find((o) => o.objectId === objectId);
            const prevBudget = found?.budgetAmount ?? 1000;
            const prevStatus = found?.status === "paused" ? "paused" : "active";
            let nextStatus: "active" | "paused" = prevStatus;
            if (action === "pause") {
              nextStatus = "paused";
            } else if (action === "resume") {
              nextStatus = "active";
            }
            return {
              previousState: { status: prevStatus, budgetAmount: prevBudget },
              appliedState: {
                status: nextStatus,
                budgetAmount: newBudgetAmount ?? prevBudget,
              },
            };
          }),
        undoAdRuleAction: ({ objectId, previousState }) =>
          Effect.sync(() => {
            opts.undone?.push({
              objectId,
              restoredStatus: previousState.status,
              restoredBudget: previousState.budgetAmount,
            });
            return { restored: true };
          }),
        getHistoricalInsights: () => Effect.succeed(opts.history ?? []),
      }),
    ),
    Layer.succeed(
      Metering,
      Metering.of({
        checkAllowance: () => Effect.succeed({ _tag: "Allowed" }),
        claimRun: () => Effect.succeed({ _tag: "Allowed" }),
      }),
    ),
  );
  const hosted = Automations.layer(AutomationsHandlers).pipe(
    Layer.provideMerge(middleware),
    Layer.provideMerge(stores),
    Layer.provideMerge(Domain.InMemory),
  );
  const clients = Layer.mergeAll(
    MemberApi.layerClientInProcess,
    InternalApi.layerClientInProcess,
  ).pipe(Layer.provideMerge(hosted));
  return Layer.mergeAll(clients, ports);
};

describe("Automated Ad Rules, Kill Switches, Backtest & Undo", () => {
  it.live(
    "evaluates ad rules, enforces global + per-ad-account kill switches and dailyRaiseLimit, and supports undo",
    () => {
      const applied: Array<{
        readonly objectId: string;
        readonly action: string;
        readonly newBudgetAmount?: number;
      }> = [];
      const undone: Array<{
        readonly objectId: string;
        readonly restoredStatus: string;
        readonly restoredBudget: number | null;
      }> = [];
      const objects: ReadonlyArray<AdObjectMetrics> = [
        {
          adAccountId: "adacct-1",
          objectId: "camp-winner",
          level: "campaign",
          name: "Winner Campaign",
          status: "active",
          budgetAmount: 10_000,
          currency: "USD",
          spend: 5_000,
          impressions: 50_000,
          reach: 40_000,
          clicks: 2_500,
          results: 100,
          ctr: 5.0,
          cpc: 2,
          cpa: 50,
          roas: 4.5,
        },
        {
          adAccountId: "adacct-1",
          objectId: "camp-wasteful",
          level: "campaign",
          name: "Wasteful Campaign",
          status: "active",
          budgetAmount: 5_000,
          currency: "USD",
          spend: 8_000,
          impressions: 10_000,
          reach: 9_000,
          clicks: 50,
          results: 1,
          ctr: 0.5,
          cpc: 160,
          cpa: 8_000,
          roas: 0.2,
        },
      ];

      return Effect.gen(function* () {
        const api = yield* MemberApi.Client;
        const index = yield* AutomationIndex;
        const store = yield* AdRuleStore;

        // 1. Create pause rule for high-CPA campaigns + rebudget raise rule for high-ROAS campaigns
        const pauseRuleId = AdRuleId.make("adr-pause-1");
        const raiseRuleId = AdRuleId.make("adr-raise-1");
        const pauseSpec: AdRuleSpec = {
          name: "Pause high CPA",
          adAccountId: "adacct-1",
          level: "campaign",
          every: "1h",
          lookback: "7d",
          filter: [{ fact: "ad.cpa", operator: "gt", value: 5_000 }],
          action: { type: "pause" },
          cooldown: "24h",
        };
        const raiseSpec: AdRuleSpec = {
          name: "Scale winners +30%",
          adAccountId: "adacct-1",
          level: "campaign",
          every: "1h",
          lookback: "7d",
          filter: [{ fact: "ad.roas", operator: "gte", value: 3.0 }],
          action: { type: "rebudget", mode: "percent", delta: 30 },
          cooldown: "24h",
        };

        yield* api.CreateAdRule(
          { ruleId: pauseRuleId, workspaceId: ws, spec: pauseSpec, activate: true },
          { consistency: "strong" },
        );
        yield* api.CreateAdRule(
          { ruleId: raiseRuleId, workspaceId: ws, spec: raiseSpec, activate: true },
          { consistency: "strong" },
        );

        // Surfaced in unified AutomationIndex with kind = "ad_rule"
        const unified = yield* index.ofWorkspace(ws);
        assert.isTrue(
          unified.some((r) => r.automationId === (pauseRuleId as string) && r.kind === "ad_rule"),
        );

        // 2. Set per-ad-account dailyRaiseLimitPercent = 20% -> +30% raise must be BLOCKED while pause SUCCEEDS
        yield* api.UpdateAdAccountControl(
          {
            workspaceId: ws,
            adAccountId: "adacct-1",
            paused: false,
            dailyRaiseLimitPercent: 20,
          },
          { consistency: "strong" },
        );

        const firstRun = yield* runDueAdRules(now);
        const pauseAct = firstRun.find((a) => a.ruleId === pauseRuleId);
        const raiseAct = firstRun.find((a) => a.ruleId === raiseRuleId);
        assert.strictEqual(pauseAct?.status, "applied");
        assert.strictEqual(pauseAct?.objectId, "camp-wasteful");
        assert.strictEqual(raiseAct?.status, "blocked");
        assert.strictEqual(raiseAct?.reason, "daily_raise_limit_exceeded");
        assert.strictEqual(applied.length, 1);

        // 3. Undo the pause action -> restores previousState ("active", 5000)
        const undoneRow = yield* undoAdRuleActivity({
          workspaceId: ws,
          activityId: pauseAct!.activityId,
          now: DateTime.add(now, { minutes: 5 }),
        });
        assert.strictEqual(undoneRow.status, "undone");
        assert.strictEqual(undone.length, 1);
        assert.strictEqual(undone[0]?.restoredStatus, "active");

        // Double undo must fail with AdRuleActivityNotUndoable
        const doubleUndo = yield* undoAdRuleActivity({
          workspaceId: ws,
          activityId: pauseAct!.activityId,
          now: DateTime.add(now, { minutes: 6 }),
        }).pipe(Effect.flip);
        assert.strictEqual(doubleUndo._tag, "AdRuleActivityNotUndoable");

        // 4. Enable per-ad-account kill switch -> subsequent ticks apply NOTHING
        yield* api.UpdateAdAccountControl(
          {
            workspaceId: ws,
            adAccountId: "adacct-1",
            paused: true,
          },
          { consistency: "strong" },
        );
        const whileKilled = yield* runDueAdRules(DateTime.add(now, { hours: 2 }));
        assert.strictEqual(whileKilled.length, 0);

        // 5. Erase workspace clears AdRuleStore completely (policy runs asynchronously)
        const internal = yield* InternalApi.Client;
        yield* internal.EraseWorkspace({ workspaceId: ws }, { consistency: "strong" });
        let afterErase = yield* store.getRule(pauseRuleId);
        for (let i = 0; i < 20 && afterErase !== null; i += 1) {
          yield* Effect.sleep("10 millis");
          afterErase = yield* store.getRule(pauseRuleId);
        }
        assert.isNull(afterErase);
      }).pipe(Effect.provide(makeLayer({ objects, applied, undone })));
    },
  );

  it.effect(
    "backtestAdRule replays 30-90 days of historical insights with ZERO mutations to ad accounts",
    () => {
      const applied: Array<{ readonly objectId: string; readonly action: string }> = [];
      const history: ReadonlyArray<HistoricalInsightPoint> = [
        {
          day: "2026-11-01",
          objectId: "camp-1",
          level: "campaign",
          name: "Launch Q4",
          spend: 4_000,
          impressions: 20_000,
          reach: 18_000,
          clicks: 800,
          results: 50,
          budgetAmount: 5_000,
        },
        {
          day: "2026-11-02",
          objectId: "camp-1",
          level: "campaign",
          name: "Launch Q4",
          spend: 6_000,
          impressions: 25_000,
          reach: 22_000,
          clicks: 900,
          results: 60,
          budgetAmount: 5_000,
        },
        {
          day: "2026-11-03",
          objectId: "camp-1",
          level: "campaign",
          name: "Launch Q4",
          spend: 5_000,
          impressions: 22_000,
          reach: 20_000,
          clicks: 850,
          results: 55,
          budgetAmount: 5_000,
        },
      ];

      return Effect.gen(function* () {
        const spec: AdRuleSpec = {
          name: "Scale Launch Q4 +15%",
          adAccountId: "adacct-1",
          level: "campaign",
          every: "24h",
          lookback: "1d",
          filter: [{ fact: "ad.spend", operator: "gte", value: 4_500 }],
          action: { type: "rebudget", mode: "percent", delta: 15 },
          cooldown: "24h",
        };
        const report = yield* backtestAdRule({
          workspaceId: ws,
          spec,
          days: 60,
          dailyRaiseLimitPercent: 20,
        });
        assert.strictEqual(report.days, 60);
        assert.strictEqual(report.objectsEvaluated, 1);
        assert.strictEqual(report.daysEvaluated, 3);
        assert.strictEqual(report.matchedCount, 2);
        assert.strictEqual(report.wouldActCount, 2);
        // Zero mutations occurred on AdsActions!
        assert.strictEqual(applied.length, 0);
      }).pipe(Effect.provide(makeLayer({ history, applied })));
    },
  );
});
