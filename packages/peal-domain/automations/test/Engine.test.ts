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
import { MemoryAdRuleStore } from "../src/AdRule/AdRuleStore.ts";
import { MemoryApprovalStore } from "../src/Approval/ApprovalStore.ts";
import { AutomationId } from "../src/Automation/Automation.id.ts";
import { AutomationIndex, MemoryAutomationIndex } from "../src/Automation/AutomationIndex.ts";
import { Automations, AutomationsHandlers } from "../src/Automations.model.ts";
import { dispatchAutomationEvent, tickScheduledAutomations } from "../src/Engine.ts";
import { InternalApi } from "../src/InternalApi.api.ts";
import { MemberApi } from "../src/MemberApi.api.ts";
import { Actions, type NotifyRequest } from "../src/Ports/Actions.ts";
import { AdsActions, type BoostPostRequest } from "../src/Ports/AdsActions.ts";
import { NoopApprovalsPort } from "../src/Ports/Approvals.ts";
import { MemoryContacts } from "../src/Ports/Contacts.ts";
import { Metering, type MeteringClaimResult } from "../src/Ports/Metering.ts";
import { type CandidatePost, Triggers } from "../src/Ports/Triggers.ts";
import type { AutomationSpec } from "../src/RuleSpec.ts";
import { MemoryRunStore, RunStore } from "../src/Run/RunStore.ts";
import { MemorySequenceStore } from "../src/Sequence/SequenceStore.ts";
import { MemoryTemplateStore } from "../src/Template/TemplateStore.ts";
import { MemoryWorkflowStore } from "../src/Workflow/WorkflowStore.ts";

const ws = WorkspaceId.make("ws-engine-1");
const user = UserId.make("user-engine");
const now = DateTime.makeUnsafe("2026-12-05T14:00:00Z");

const makeTestLayer = (options?: {
  readonly notifications?: Array<NotifyRequest>;
  readonly boosts?: Array<BoostPostRequest>;
  readonly candidates?: ReadonlyArray<CandidatePost>;
  readonly metering?: (runId: string) => MeteringClaimResult;
}) => {
  const notifications = options?.notifications ?? [];
  const boosts = options?.boosts ?? [];
  const candidates = options?.candidates ?? [];
  const meteringFn = options?.metering ?? (() => ({ _tag: "Allowed" as const }));

  const stores = Layer.mergeAll(
    MemoryAutomationIndex,
    MemorySequenceStore,
    MemoryWorkflowStore,
    MemoryAdRuleStore,
    MemoryApprovalStore,
    MemoryTemplateStore,
    MemoryRunStore,
    NoopApprovalsPort,
    MemoryContacts,
  );
  const auth = Layer.mergeAll(
    Layer.succeed(Session, (effect) =>
      Effect.provideService(
        effect,
        CurrentActor,
        member(
          ws,
          ["automations:read", "automations:manage", "automations:controls", "automations:approve"],
          user,
        ),
      ),
    ),
    Layer.succeed(Audited, (effect) => effect),
  );
  const model = Automations.layer(AutomationsHandlers).pipe(
    Layer.provideMerge(auth),
    Layer.provideMerge(stores),
    Layer.provideMerge(Domain.InMemory),
  );
  const clients = Layer.mergeAll(
    MemberApi.layerClientInProcess,
    InternalApi.layerClientInProcess,
  ).pipe(Layer.provideMerge(model));

  const ports = Layer.mergeAll(
    Layer.succeed(
      Actions,
      Actions.of({
        sendNotification: (req) =>
          Effect.sync(() => {
            notifications.push(req);
            return { delivered: true };
          }),
        callWebhook: () => Effect.succeed({ status: 200 }),
        sendMessage: ({ runId }) => Effect.succeed({ messageId: `msg:${runId}` }),
        replyToComment: ({ runId }) => Effect.succeed({ replyId: `reply:${runId}` }),
        handoffConversation: () => Effect.succeed({ handedOff: true }),
        runAiStep: () => Effect.succeed({ output: "ok" }),
      }),
    ),
    Layer.succeed(
      AdsActions,
      AdsActions.of({
        boostPost: (req) =>
          Effect.sync(() => {
            boosts.push(req);
            return { boostId: `boost:${req.postId}`, committed: req.budgetAmount };
          }),
        listAdObjects: () => Effect.succeed([]),
        applyAdRuleAction: () =>
          Effect.succeed({
            previousState: { status: "active", budgetAmount: 1000 },
            appliedState: { status: "paused", budgetAmount: 1000 },
          }),
        undoAdRuleAction: () => Effect.succeed({ restored: true }),
        getHistoricalInsights: () => Effect.succeed([]),
      }),
    ),
    Layer.succeed(
      Triggers,
      Triggers.of({
        listCandidatePosts: () => Effect.succeed(candidates),
        hasCommentAutomationPriority: () => Effect.succeed(false),
        recentSampleFacts: () => Effect.succeed(null),
      }),
    ),
    Layer.succeed(
      Metering,
      Metering.of({
        checkAllowance: () => Effect.succeed({ _tag: "Allowed" }),
        claimRun: ({ runId }) => Effect.sync(() => meteringFn(runId)),
      }),
    ),
  );

  return Layer.mergeAll(clients, ports);
};

describe("Automations engine execution guarantees", () => {
  it.effect(
    "deduplicates redelivered events, prevents automation loops, and honors cooldowns",
    () => {
      const notifications: Array<NotifyRequest> = [];
      const spec: AutomationSpec = {
        name: "Post failure alert",
        kind: "event",
        trigger: {
          type: "event",
          event: "post.failed",
          filter: [{ fact: "post.platform", operator: "eq", value: "instagram" }],
        },
        steps: [
          {
            type: "notify.send",
            channel: "email",
            target: "ops@example.invalid",
            message: "Failed {{post.id}}",
          },
        ],
        cooldownSeconds: 600,
      };

      return Effect.gen(function* () {
        const api = yield* MemberApi.Client;
        const store = yield* RunStore;
        const index = yield* AutomationIndex;
        const id = AutomationId.make("auto-evt-1");
        yield* api.CreateAutomation(
          { automationId: id, workspaceId: ws, spec, activate: true },
          { consistency: "strong" },
        );
        // Ensure projection row is present
        yield* index.put({
          automationId: id,
          workspaceId: ws,
          kind: "event",
          name: spec.name,
          description: null,
          status: "active",
          version: 1,
          eventType: "post.failed",
          scheduleInterval: null,
          spec,
          createdAt: now,
          updatedAt: now,
        });

        const event = {
          eventId: "evt-100",
          workspaceId: ws,
          type: "post.failed",
          occurredAt: now,
          resourceId: "post-1",
          facts: { post: { id: "post-1", platform: "instagram", reason: "tokenExpired" } },
        };

        const first = yield* dispatchAutomationEvent(event);
        assert.strictEqual(first.length, 1);
        assert.strictEqual(first[0]?.status, "succeeded");
        assert.strictEqual(notifications.length, 1);
        assert.strictEqual(notifications[0]?.message, "Failed post-1");

        // Redelivered event with same eventId: deduplicated!
        const redelivered = yield* dispatchAutomationEvent(event);
        assert.strictEqual(redelivered[0]?.status, "duplicate");
        assert.strictEqual(notifications.length, 1);

        // Different eventId on same subject within 600s cooldown: skipped!
        const withinCooldown = yield* dispatchAutomationEvent({
          ...event,
          eventId: "evt-101",
          occurredAt: DateTime.add(now, { seconds: 120 }),
        });
        assert.strictEqual(withinCooldown[0]?.status, "skipped_cooldown");
        assert.strictEqual(notifications.length, 1);

        // Automated output loop guard: automated flag or marked outputId never re-triggers!
        const looped = yield* dispatchAutomationEvent({
          ...event,
          eventId: "evt-102",
          resourceId: "post-2",
          automated: true,
        });
        assert.strictEqual(looped.length, 0);

        yield* store.markAutomatedOutput({ workspaceId: ws, outputId: "post-3", at: now });
        const loopedById = yield* dispatchAutomationEvent({
          ...event,
          eventId: "evt-103",
          resourceId: "post-3",
        });
        assert.strictEqual(loopedById.length, 0);
        assert.strictEqual(notifications.length, 1);
      }).pipe(Effect.provide(makeTestLayer({ notifications })));
    },
  );

  it.effect(
    "pauses workspace when automationRuns allowance is exhausted without payment method",
    () => {
      const notifications: Array<NotifyRequest> = [];
      const spec: AutomationSpec = {
        name: "Metered alert",
        kind: "event",
        trigger: { type: "event", event: "post.published" },
        steps: [
          {
            type: "notify.send",
            channel: "email",
            target: "ops@example.invalid",
            message: "Live {{post.id}}",
          },
        ],
      };

      return Effect.gen(function* () {
        const api = yield* MemberApi.Client;
        const internal = yield* InternalApi.Client;
        const index = yield* AutomationIndex;
        const id = AutomationId.make("auto-meter-1");
        yield* api.CreateAutomation(
          { automationId: id, workspaceId: ws, spec, activate: true },
          { consistency: "strong" },
        );
        yield* index.put({
          automationId: id,
          workspaceId: ws,
          kind: "event",
          name: spec.name,
          description: null,
          status: "active",
          version: 1,
          eventType: "post.published",
          scheduleInterval: null,
          spec,
          createdAt: now,
          updatedAt: now,
        });

        const res = yield* dispatchAutomationEvent({
          eventId: "evt-m1",
          workspaceId: ws,
          type: "post.published",
          occurredAt: now,
          resourceId: "post-m1",
          facts: { post: { id: "post-m1", platform: "linkedin" } },
        });
        assert.strictEqual(res[0]?.status, "paused_allowance");
        assert.strictEqual(notifications.length, 0);

        const controls = yield* internal.InternalControls.get(ws, { atLeast: [] });
        assert.strictEqual(controls?.allowancePaused, true);
        assert.strictEqual(controls?.allowancePauseReason, "paymentMethodRequired");
      }).pipe(
        Effect.provide(
          makeTestLayer({
            notifications,
            metering: () => ({ _tag: "Paused", reason: "paymentMethodRequired", resetsAt: null }),
          }),
        ),
      );
    },
  );

  it.effect(
    "executes scheduled viral-post boosts respecting maxChangesPerDay and ad-account kill switch",
    () => {
      const boosts: Array<BoostPostRequest> = [];
      const notifications: Array<NotifyRequest> = [];
      const spec: AutomationSpec = {
        name: "Boost viral IG posts",
        kind: "schedule",
        trigger: {
          type: "schedule",
          every: "1h",
          subjects: { each: "post", publishedWithin: "48h", platforms: ["instagram"] },
          filter: [{ fact: "metrics.likes", operator: "gte", value: 100 }],
        },
        steps: [
          {
            type: "ads.boost_post",
            adAccountId: "ad-acc-1",
            budgetAmount: 2500,
            budgetKind: "total",
            currency: "USD",
            durationDays: 3,
          },
          {
            type: "notify.send",
            channel: "slack",
            target: "https://hooks.example.invalid/services/T1/B1/X1",
            message: "Boosted viral post {{post.id}}",
          },
        ],
        maxChangesPerDay: 4,
      };

      const candidates: ReadonlyArray<CandidatePost> = [
        {
          postId: "post-viral-1",
          socialAccountId: "sa-1",
          platform: "instagram",
          publishedAt: "2026-12-05T10:00:00Z",
          metrics: {
            likes: 220,
            comments: 15,
            shares: 8,
            impressions: 4000,
            reach: 3500,
            engagementRate: 6.1,
          },
        },
        {
          postId: "post-low-2",
          socialAccountId: "sa-1",
          platform: "instagram",
          publishedAt: "2026-12-05T11:00:00Z",
          metrics: {
            likes: 12,
            comments: 1,
            shares: 0,
            impressions: 300,
            reach: 280,
            engagementRate: 4.3,
          },
        },
      ];

      return Effect.gen(function* () {
        const api = yield* MemberApi.Client;
        const index = yield* AutomationIndex;
        const id = AutomationId.make("auto-viral-1");
        yield* api.CreateAutomation(
          { automationId: id, workspaceId: ws, spec, activate: true },
          { consistency: "strong" },
        );
        yield* index.put({
          automationId: id,
          workspaceId: ws,
          kind: "schedule",
          name: spec.name,
          description: null,
          status: "active",
          version: 1,
          eventType: null,
          scheduleInterval: "1h",
          spec,
          createdAt: now,
          updatedAt: now,
        });

        const firstTick = yield* tickScheduledAutomations(now);
        assert.strictEqual(firstTick.length, 2);
        assert.strictEqual(firstTick[0]?.status, "succeeded");
        assert.strictEqual(firstTick[1]?.status, "skipped");
        assert.strictEqual(boosts.length, 1);
        assert.strictEqual(boosts[0]?.postId, "post-viral-1");
        assert.strictEqual(notifications.length, 1);

        // Pause the ad account via kill switch, advance 2 hours: boost step must be skipped!
        yield* api.UpdateAdAccountControl(
          { workspaceId: ws, adAccountId: "ad-acc-1", paused: true },
          { consistency: "strong" },
        );
        const later = DateTime.add(now, { hours: 2 });
        const secondTick = yield* tickScheduledAutomations(later);
        assert.strictEqual(secondTick[0]?.steps[0]?.status, "skipped");
        assert.strictEqual(secondTick[0]?.steps[0]?.errorCode, "ad_account_paused");
        assert.strictEqual(boosts.length, 1);
      }).pipe(Effect.provide(makeTestLayer({ boosts, notifications, candidates })));
    },
  );
});
