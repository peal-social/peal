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
import { ApprovalId } from "../src/Approval/Approval.id.ts";
import { ApprovalStore, MemoryApprovalStore } from "../src/Approval/ApprovalStore.ts";
import { AutomationId } from "../src/Automation/Automation.id.ts";
import { MemoryAutomationIndex } from "../src/Automation/AutomationIndex.ts";
import { Automations, AutomationsHandlers } from "../src/Automations.model.ts";
import {
  dispatchAutomationEvent,
  expireDueApprovals,
  finalizeRejectedApproval,
  resumeApprovedRun,
} from "../src/Engine.ts";
import { InternalApi } from "../src/InternalApi.api.ts";
import { MemberApi } from "../src/MemberApi.api.ts";
import { Actions, type NotifyRequest } from "../src/Ports/Actions.ts";
import { AdsActions } from "../src/Ports/AdsActions.ts";
import { type ApprovalNotice, ApprovalsPort } from "../src/Ports/Approvals.ts";
import { MemoryContacts } from "../src/Ports/Contacts.ts";
import { Metering } from "../src/Ports/Metering.ts";
import { Triggers } from "../src/Ports/Triggers.ts";
import type { AutomationSpec } from "../src/RuleSpec.ts";
import { MemoryRunStore, RunStore } from "../src/Run/RunStore.ts";
import { MemorySequenceStore } from "../src/Sequence/SequenceStore.ts";
import {
  builtInTemplates,
  materializeTemplateSpec,
  MemoryTemplateStore,
  TemplateStore,
} from "../src/Template/TemplateStore.ts";
import { MemoryWorkflowStore } from "../src/Workflow/WorkflowStore.ts";

const ws = WorkspaceId.make("ws-appr-1");
const user = UserId.make("user-approver");
const now = DateTime.makeUnsafe("2026-12-05T16:00:00Z");

const makeLayer = (opts: {
  readonly notifications: Array<NotifyRequest>;
  readonly notices: Array<ApprovalNotice>;
}) => {
  const actor = member(
    ws,
    ["automations:read", "automations:manage", "automations:controls", "automations:approve"],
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
  const hosted = Automations.layer(AutomationsHandlers).pipe(
    Layer.provideMerge(middleware),
    Layer.provideMerge(stores),
    Layer.provideMerge(Domain.InMemory),
  );
  const clients = Layer.mergeAll(
    MemberApi.layerClientInProcess,
    InternalApi.layerClientInProcess,
  ).pipe(Layer.provideMerge(hosted));

  const ports = Layer.mergeAll(
    Layer.succeed(
      Actions,
      Actions.of({
        sendNotification: (req) =>
          Effect.sync(() => {
            opts.notifications.push(req);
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
      Metering,
      Metering.of({
        checkAllowance: () => Effect.succeed({ _tag: "Allowed" }),
        claimRun: () => Effect.succeed({ _tag: "Allowed" }),
      }),
    ),
    Layer.succeed(
      ApprovalsPort,
      ApprovalsPort.of({
        notify: (notice) =>
          Effect.sync(() => {
            opts.notices.push(notice);
          }),
      }),
    ),
  );

  return Layer.mergeAll(clients, ports);
};

describe("Human-in-the-loop Approvals & Reusable Templates", () => {
  it.live(
    "pauses at approval.request, resumes remaining steps on approve, stops on reject, and expires overdue requests",
    () => {
      const notifications: Array<NotifyRequest> = [];
      const notices: Array<ApprovalNotice> = [];

      return Effect.gen(function* () {
        const api = yield* MemberApi.Client;
        const approvalStore = yield* ApprovalStore;
        const runStore = yield* RunStore;
        const autoId = AutomationId.make("auto-appr-1");

        const spec: AutomationSpec = {
          name: "Approval-gated alert",
          kind: "event",
          trigger: { type: "event", event: "post.failed" },
          steps: [
            {
              type: "approval.request",
              title: "Approve escalation for {{post.id}}",
              summary: "Post {{post.id}} failed on {{post.platform}}",
              expiresIn: "1h",
            },
            {
              type: "notify.send",
              channel: "email",
              target: "ops@example.com",
              message: "Approved escalation for {{post.id}}",
            },
          ],
        };

        const created = yield* api.CreateAutomation(
          { automationId: autoId, workspaceId: ws, spec, activate: true },
          { consistency: "strong" },
        );
        const listed = yield* api.ListAutomations(
          {},
          {
            take: 10,
            atLeast: created.commits.map(({ stream, version }) => ({ stream, version })),
          },
        );
        assert.strictEqual(listed.entries.length, 1);

        // 1. Trigger event #1 -> pauses at approval.request (no notification sent yet!)
        const [run1] = yield* dispatchAutomationEvent({
          eventId: "evt-appr-1",
          workspaceId: ws,
          type: "post.failed",
          occurredAt: now,
          resourceId: "post-1",
          facts: { post: { id: "post-1", platform: "instagram" } },
        });
        assert.strictEqual(run1?.status, "waiting_approval");
        assert.strictEqual(notifications.length, 0);
        assert.strictEqual(notices.length, 1);
        assert.strictEqual(notices[0]?.status, "pending");

        const appr1Id = ApprovalId.make(run1!.steps[0]!.actionId!);
        const appr1 = yield* approvalStore.getApproval(appr1Id);
        assert.isNotNull(appr1);
        assert.strictEqual(appr1?.status, "pending");

        // 2. Approve -> ApproveRequest succeeds & resumeApprovedRun executes remaining notify.send!
        yield* api.ApproveRequest(
          { approvalId: appr1Id, workspaceId: ws, automationId: autoId, note: "Looks good" },
          { consistency: "strong" },
        );
        const resumed = yield* resumeApprovedRun({
          approval: { ...appr1!, status: "approved", decidedBy: user },
          now: DateTime.add(now, { minutes: 5 }),
        });
        assert.strictEqual(resumed.status, "succeeded");
        assert.strictEqual(notifications.length, 1);
        assert.strictEqual(notifications[0]?.message, "Approved escalation for post-1");

        const finishedRun1 = yield* runStore.getRun(run1!.runId);
        assert.strictEqual(finishedRun1?.status, "succeeded");

        // 3. Trigger event #2 -> reject stops remaining steps
        const [run2] = yield* dispatchAutomationEvent({
          eventId: "evt-appr-2",
          workspaceId: ws,
          type: "post.failed",
          occurredAt: now,
          resourceId: "post-2",
          facts: { post: { id: "post-2", platform: "instagram" } },
        });
        const appr2Id = ApprovalId.make(run2!.steps[0]!.actionId!);
        const appr2 = yield* approvalStore.getApproval(appr2Id);
        yield* api.RejectRequest(
          { approvalId: appr2Id, workspaceId: ws, automationId: autoId, reason: "False alarm" },
          { consistency: "strong" },
        );
        yield* finalizeRejectedApproval({
          approval: { ...appr2!, status: "rejected", decidedBy: user },
          now: DateTime.add(now, { minutes: 10 }),
        });
        assert.strictEqual(notifications.length, 1); // still 1 — rejected step did NOT run
        const finishedRun2 = yield* runStore.getRun(run2!.runId);
        assert.strictEqual(finishedRun2?.status, "skipped");
        assert.strictEqual(finishedRun2?.errorCode, "approval_rejected");

        // 4. Trigger event #3 -> expires cleanly after 1h
        const [run3] = yield* dispatchAutomationEvent({
          eventId: "evt-appr-3",
          workspaceId: ws,
          type: "post.failed",
          occurredAt: now,
          resourceId: "post-3",
          facts: { post: { id: "post-3", platform: "instagram" } },
        });
        const expiredCount = yield* expireDueApprovals(DateTime.add(now, { hours: 2 }));
        assert.strictEqual(expiredCount, 1);
        const finishedRun3 = yield* runStore.getRun(run3!.runId);
        assert.strictEqual(finishedRun3?.status, "skipped");
        assert.strictEqual(finishedRun3?.errorCode, "approval_expired");

        // 5. Built-in templates & placeholder materialization
        assert.strictEqual(builtInTemplates.length, 6);
        const tplStore = yield* TemplateStore;
        const viral = yield* tplStore.getTemplate(ws, builtInTemplates[1]!.templateId);
        assert.isNotNull(viral);
        const materialized = materializeTemplateSpec(viral!.spec, {
          adAccountId: "meta:1001@ws-appr-1",
        }) as { steps: Array<{ adAccountId?: string }> };
        assert.strictEqual(materialized.steps[1]?.adAccountId, "meta:1001@ws-appr-1");

        // 6. EraseWorkspace wipes approvals & custom templates
        const internal = yield* InternalApi.Client;
        yield* internal.EraseWorkspace({ workspaceId: ws }, { consistency: "strong" });
        let left = yield* approvalStore.ofWorkspace(ws);
        for (let i = 0; i < 20 && left.length > 0; i += 1) {
          yield* Effect.sleep("10 millis");
          left = yield* approvalStore.ofWorkspace(ws);
        }
        assert.strictEqual(left.length, 0);
      }).pipe(Effect.provide(makeLayer({ notifications, notices })));
    },
  );
});
