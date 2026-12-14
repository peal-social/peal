import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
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
import { MemoryAutomationIndex } from "../src/Automation/AutomationIndex.ts";
import { Automations, AutomationsHandlers } from "../src/Automations.model.ts";
import { InternalApi } from "../src/InternalApi.api.ts";
import { MemberApi } from "../src/MemberApi.api.ts";
import { Actions, type AutomatedMessageRequest } from "../src/Ports/Actions.ts";
import { AdsActions } from "../src/Ports/AdsActions.ts";
import { Announcements, type AutomationFact } from "../src/Ports/Announcements.ts";
import { Contacts, MemoryContacts } from "../src/Ports/Contacts.ts";
import { Metering } from "../src/Ports/Metering.ts";
import { Triggers } from "../src/Ports/Triggers.ts";
import { MemoryRunStore } from "../src/Run/RunStore.ts";
import { MemorySequenceStore } from "../src/Sequence/SequenceStore.ts";
import { MemoryTemplateStore } from "../src/Template/TemplateStore.ts";
import { ExecutionId, WorkflowId } from "../src/Workflow/Workflow.id.ts";
import { validateWorkflowGraph, type WorkflowSpec } from "../src/Workflow/WorkflowGraph.ts";
import { MemoryWorkflowStore, WorkflowStore } from "../src/Workflow/WorkflowStore.ts";
import {
  dispatchWorkflowTrigger,
  executeWorkflowDirectly,
  resumeWaitingWorkflowsForReply,
  runDueWorkflowExecutions,
} from "../src/WorkflowEngine.ts";

const ws = WorkspaceId.make("ws-wf-1");
const user = UserId.make("user-owner");
const now = DateTime.makeUnsafe("2026-12-05T12:00:00Z");

const makeLayer = (opts: {
  readonly sentMessages: Array<AutomatedMessageRequest>;
  readonly announced: Array<AutomationFact>;
  readonly commentPriority?: boolean;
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
  const auth = Layer.mergeAll(
    Layer.succeed(Session, (effect) => Effect.provideService(effect, CurrentActor, actor)),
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
        sendNotification: () => Effect.succeed({ delivered: true }),
        callWebhook: () => Effect.succeed({ status: 200 }),
        sendMessage: (req) =>
          Effect.sync(() => {
            opts.sentMessages.push(req);
            return { messageId: `msg:${req.runId}` };
          }),
        replyToComment: ({ runId }) => Effect.succeed({ replyId: `reply:${runId}` }),
        handoffConversation: () => Effect.succeed({ handedOff: true }),
        runAiStep: ({ prompt }) => Effect.succeed({ output: `AI(${prompt})` }),
      }),
    ),
    Layer.succeed(
      AdsActions,
      AdsActions.of({
        boostPost: () => Effect.succeed({ boostId: "b1", committed: 100 }),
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
        listCandidatePosts: () => Effect.succeed([]),
        hasCommentAutomationPriority: () => Effect.succeed(opts.commentPriority ?? false),
        recentSampleFacts: () => Effect.succeed(null),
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
      Announcements,
      Announcements.of({
        announce: (fact) => Effect.sync(() => void opts.announced.push(fact)),
      }),
    ),
  );

  return clients.pipe(Layer.provideMerge(ports));
};

describe("Chat Workflows static graph validator", () => {
  it("catches duplicate IDs, missing trigger, unreachable nodes, HUMAN_AGENT, and platform mismatches", () => {
    const violations = validateWorkflowGraph({
      name: "Broken graph",
      graph: {
        trigger: { type: "inbound_message", platforms: ["whatsapp"] },
        nodes: [
          { id: "n1", type: "trigger" },
          { id: "n1", type: "send_message", config: { text: "Dup", tag: "HUMAN_AGENT" } },
          { id: "n2", type: "reply_to_comment", config: { text: "Nope on WA" } },
          { id: "orphan", type: "end" },
        ],
        edges: [{ id: "e1", source: "n1", target: "missing" }],
      },
    });
    assert.isTrue(violations.some((v) => v.includes("Duplicate node id")));
    assert.isTrue(violations.some((v) => v.includes("HUMAN_AGENT")));
    assert.isTrue(violations.some((v) => v.includes("missing target")));
    assert.isTrue(violations.some((v) => v.includes("unreachable")));
    assert.isTrue(violations.some((v) => v.includes("reply_to_comment")));
  });

  it("rejects automated reply_to_comment nodes targeting YouTube", () => {
    const violations = validateWorkflowGraph({
      name: "YouTube comment auto-reply",
      graph: {
        trigger: { type: "comment", platforms: ["youtube"] },
        nodes: [
          { id: "n1", type: "trigger" },
          { id: "n2", type: "reply_to_comment", config: { text: "Auto reply" } },
        ],
        edges: [{ id: "e1", source: "n1", target: "n2" }],
      },
    });
    assert.isTrue(violations.some((v) => v.includes("reply_to_comment")));
  });
});

describe("Chat Workflows lifecycle & execution engine", () => {
  it.effect(
    "enforces draft/paused edit lock, version history & restore, wait_for_reply resume + timeout, CRM mutations, and webhook announcements",
    () => {
      const sentMessages: Array<AutomatedMessageRequest> = [];
      const announced: Array<AutomationFact> = [];
      const wfId = WorkflowId.make("wf-lead-qual");

      const specV1: WorkflowSpec = {
        name: "Lead qualifier",
        graph: {
          trigger: {
            type: "inbound_message",
            keywords: ["pricing"],
            matchMode: "contains",
            onlyFirstMessage: true,
          },
          cooldownHours: 4,
          nodes: [
            { id: "t1", type: "trigger" },
            { id: "tag1", type: "add_tag", config: { tag: "pricing-inquiry" } },
            {
              id: "var1",
              type: "set_variable",
              config: { variable: "greeting", value: "Hi there" },
            },
            {
              id: "msg1",
              type: "send_message",
              config: { text: "{{greeting}}! You said: {{lastMessage}}. What is your team size?" },
            },
            {
              id: "wait1",
              type: "wait_for_reply",
              config: { saveAs: "teamSize", timeout: "1h" },
            },
            {
              id: "field1",
              type: "set_field",
              config: { field: "team_size", value: "{{teamSize}}" },
            },
            {
              id: "ai1",
              type: "ai",
              config: {
                provider: "openai",
                model: "gpt-4o-mini",
                prompt: "Recommend plan for {{teamSize}}",
                saveAs: "planHint",
              },
            },
            {
              id: "msgReply",
              type: "send_message",
              config: { text: "Suggestion: {{planHint}}" },
            },
            {
              id: "msgTimeout",
              type: "send_message",
              config: { text: "No worries, ping us anytime!" },
            },
            { id: "end1", type: "end" },
          ],
          edges: [
            { id: "e1", source: "t1", target: "tag1" },
            { id: "e2", source: "tag1", target: "var1" },
            { id: "e3", source: "var1", target: "msg1" },
            { id: "e4", source: "msg1", target: "wait1" },
            { id: "e5", source: "wait1", target: "field1", branch: "reply" },
            { id: "e6", source: "field1", target: "ai1" },
            { id: "e7", source: "ai1", target: "msgReply" },
            { id: "e8", source: "msgReply", target: "end1" },
            { id: "e9", source: "wait1", target: "msgTimeout", branch: "timeout" },
            { id: "e10", source: "msgTimeout", target: "end1" },
          ],
        },
      };

      return Effect.gen(function* () {
        const api = yield* MemberApi.Client;
        const wfStore = yield* WorkflowStore;
        const contactsPort = yield* Contacts;

        // 1. Create active workflow
        yield* api.CreateWorkflow(
          { workflowId: wfId, workspaceId: ws, spec: specV1, activate: true },
          { consistency: "strong" },
        );

        // 2. Editing while active MUST fail with WorkflowActiveEditRefused
        const editWhileActive = yield* api
          .UpdateWorkflow(
            { workflowId: wfId, workspaceId: ws, spec: { ...specV1, name: "Edited active" } },
            { consistency: "strong" },
          )
          .pipe(Effect.flip);
        assert.strictEqual(editWhileActive._tag, "WorkflowActiveEditRefused");

        // 3. Pause -> edit (v2) -> restore v1 (v3) -> activate
        yield* api.PauseWorkflow({ workflowId: wfId, workspaceId: ws }, { consistency: "strong" });
        yield* api.UpdateWorkflow(
          { workflowId: wfId, workspaceId: ws, spec: { ...specV1, name: "Lead qualifier v2" } },
          { consistency: "strong" },
        );
        const restored = yield* api.RestoreWorkflowVersion(
          { workflowId: wfId, workspaceId: ws, targetVersion: 1 },
          { consistency: "strong" },
        );
        assert.strictEqual(restored.reply.version, 3);
        yield* api.ActivateWorkflow(
          { workflowId: wfId, workspaceId: ws },
          { consistency: "strong" },
        );

        yield* wfStore.putWorkflow({
          workflowId: wfId,
          workspaceId: ws,
          name: specV1.name,
          description: null,
          triggerType: "inbound_message",
          status: "active",
          version: 3,
          spec: specV1,
          createdAt: now,
          updatedAt: now,
        });

        // 4. Non-first message ignored because onlyFirstMessage=true
        const ignored = yield* dispatchWorkflowTrigger({
          eventId: "ev-nonfirst",
          workspaceId: ws,
          triggerType: "inbound_message",
          occurredAt: now,
          contactId: "c-1",
          text: "Need pricing",
          isFirstMessage: false,
        });
        assert.strictEqual(ignored.length, 0);

        // 5. First message matches -> tags contact, sends msg1, pauses at wait_for_reply
        const started = yield* dispatchWorkflowTrigger({
          eventId: "ev-first-1",
          workspaceId: ws,
          triggerType: "inbound_message",
          occurredAt: now,
          contactId: "c-1",
          text: "Need pricing please",
          isFirstMessage: true,
        });
        assert.strictEqual(started.length, 1);
        assert.strictEqual(started[0]?.status, "waiting");
        assert.strictEqual(sentMessages.length, 1);
        assert.isTrue(sentMessages[0]?.text.includes("Hi there! You said: Need pricing please."));
        assert.isTrue(announced.some((a) => a._tag === "WorkflowRunStarted"));

        // 6. Contact replies -> resumes wait_for_reply, saves teamSize field, runs AI node, sends suggestion, completes!
        const resumed = yield* dispatchWorkflowTrigger({
          eventId: "ev-reply-1",
          workspaceId: ws,
          triggerType: "inbound_message",
          occurredAt: DateTime.add(now, { minutes: 10 }),
          contactId: "c-1",
          text: "25 seats",
          isFirstMessage: false,
        });
        assert.strictEqual(resumed.length, 1);
        assert.strictEqual(resumed[0]?.status, "completed");
        assert.strictEqual(sentMessages.length, 2);
        assert.strictEqual(sentMessages[1]?.text, "Suggestion: AI(Recommend plan for 25 seats)");
        assert.isTrue(announced.some((a) => a._tag === "WorkflowRunCompleted"));

        const contact = yield* contactsPort.getContact(ws, "c-1");
        assert.isTrue(contact?.tags.includes("pricing-inquiry"));
        assert.strictEqual(contact?.fields["team_size"], "25 seats");

        const events = yield* wfStore.listExecutionEvents(started[0]!.executionId);
        assert.isTrue(events.length >= 7);

        // 7. CooldownHours prevents re-triggering same contact within 4 hours
        const withinCooldown = yield* dispatchWorkflowTrigger({
          eventId: "ev-cd-1",
          workspaceId: ws,
          triggerType: "inbound_message",
          occurredAt: DateTime.add(now, { hours: 1 }),
          contactId: "c-1",
          text: "pricing again",
          isFirstMessage: true,
        });
        assert.strictEqual(withinCooldown.length, 0);

        // 8. Second contact triggers wait_for_reply and times out after 1h -> follows timeout branch!
        const started2 = yield* dispatchWorkflowTrigger({
          eventId: "ev-first-2",
          workspaceId: ws,
          triggerType: "inbound_message",
          occurredAt: now,
          contactId: "c-2",
          text: "pricing",
          isFirstMessage: true,
        });
        assert.strictEqual(started2[0]?.status, "waiting");

        const timedOut = yield* runDueWorkflowExecutions(DateTime.add(now, { hours: 2 }));
        assert.strictEqual(timedOut.length, 1);
        assert.strictEqual(timedOut[0]?.status, "completed");
        assert.strictEqual(sentMessages.at(-1)?.text, "No worries, ping us anytime!");
      }).pipe(Effect.provide(makeLayer({ sentMessages, announced })));
    },
  );

  it.effect(
    "deduplicates referral triggers within 60s, honors comment-to-DM priority, and supports dry-run test executions",
    () => {
      const sentMessages: Array<AutomatedMessageRequest> = [];
      const announced: Array<AutomationFact> = [];
      const refWfId = WorkflowId.make("wf-ref-1");
      const commentWfId = WorkflowId.make("wf-comment-1");

      return Effect.gen(function* () {
        const wfStore = yield* WorkflowStore;
        const refSpec: WorkflowSpec = {
          name: "Referral welcome",
          graph: {
            trigger: { type: "referral", referralRef: "ig_promo" },
            nodes: [
              { id: "t1", type: "trigger" },
              { id: "m1", type: "send_message", config: { text: "Welcome from {{referral.ref}}" } },
              { id: "e1", type: "end" },
            ],
            edges: [
              { id: "ed1", source: "t1", target: "m1" },
              { id: "ed2", source: "m1", target: "e1" },
            ],
          },
        };
        const commentSpec: WorkflowSpec = {
          name: "Comment entry",
          graph: {
            trigger: { type: "comment", keywords: ["info"] },
            nodes: [
              { id: "t1", type: "trigger" },
              { id: "m1", type: "send_message", config: { text: "DM from workflow" } },
            ],
            edges: [{ id: "ed1", source: "t1", target: "m1" }],
          },
        };

        yield* wfStore.putWorkflow({
          workflowId: refWfId,
          workspaceId: ws,
          name: refSpec.name,
          description: null,
          triggerType: "referral",
          status: "active",
          version: 1,
          spec: refSpec,
          createdAt: now,
          updatedAt: now,
        });
        yield* wfStore.putWorkflow({
          workflowId: commentWfId,
          workspaceId: ws,
          name: commentSpec.name,
          description: null,
          triggerType: "comment",
          status: "active",
          version: 1,
          spec: commentSpec,
          createdAt: now,
          updatedAt: now,
        });

        // Referral fires once, second within 30s is deduplicated (60s dedupe window)
        const r1 = yield* dispatchWorkflowTrigger({
          eventId: "ref-1",
          workspaceId: ws,
          triggerType: "referral",
          occurredAt: now,
          contactId: "c-ref",
          referral: { ref: "ig_promo" },
        });
        assert.strictEqual(r1.length, 1);

        const r2 = yield* dispatchWorkflowTrigger({
          eventId: "ref-2",
          workspaceId: ws,
          triggerType: "referral",
          occurredAt: DateTime.add(now, { seconds: 30 }),
          contactId: "c-ref",
          referral: { ref: "ig_promo" },
        });
        assert.strictEqual(r2.length, 0);

        // Comment trigger yields to comment-to-DM when commentPriority=true
        const c1 = yield* dispatchWorkflowTrigger({
          eventId: "cmt-1",
          workspaceId: ws,
          triggerType: "comment",
          occurredAt: now,
          contactId: "c-cmt",
          socialAccountId: "sa-ig",
          text: "send info please",
        });
        assert.strictEqual(c1.length, 0);

        // Test execution dry-run sends zero external messages
        const beforeCount = sentMessages.length;
        const wfRow = yield* wfStore.getWorkflow(refWfId);
        const testExec = yield* executeWorkflowDirectly({
          workflow: wfRow!,
          executionId: ExecutionId.make("exec-test-1"),
          contactId: "c-test",
          testMode: true,
          now,
          variables: { referral: { ref: "ig_promo" } },
        });
        assert.strictEqual(testExec.status, "completed");
        assert.strictEqual(sentMessages.length, beforeCount);
      }).pipe(Effect.provide(makeLayer({ sentMessages, announced, commentPriority: true })));
    },
  );

  it.effect(
    "advances non-test delay nodes to downstream nodes when runDueWorkflowExecutions fires at resumeAt",
    () => {
      const sentMessages: Array<AutomatedMessageRequest> = [];
      const announced: Array<AutomationFact> = [];
      const wfId = WorkflowId.make("wf-delay-advance");

      const delaySpec: WorkflowSpec = {
        name: "Delayed follow-up",
        graph: {
          trigger: { type: "inbound_message", keywords: ["demo"] },
          nodes: [
            { id: "t1", type: "trigger" },
            { id: "msg1", type: "send_message", config: { text: "Before delay" } },
            { id: "delay1", type: "delay", config: { duration: "10m" } },
            { id: "msg2", type: "send_message", config: { text: "After first delay" } },
            { id: "delay2", type: "delay", config: { duration: "5m" } },
            { id: "msg3", type: "send_message", config: { text: "After second delay" } },
            { id: "end1", type: "end" },
          ],
          edges: [
            { id: "e1", source: "t1", target: "msg1" },
            { id: "e2", source: "msg1", target: "delay1" },
            { id: "e3", source: "delay1", target: "msg2" },
            { id: "e4", source: "msg2", target: "delay2" },
            { id: "e5", source: "delay2", target: "msg3" },
            { id: "e6", source: "msg3", target: "end1" },
          ],
        },
      };

      return Effect.gen(function* () {
        const wfStore = yield* WorkflowStore;
        yield* wfStore.putWorkflow({
          workflowId: wfId,
          workspaceId: ws,
          name: delaySpec.name,
          description: null,
          triggerType: "inbound_message",
          status: "active",
          version: 1,
          spec: delaySpec,
          createdAt: now,
          updatedAt: now,
        });

        const started = yield* dispatchWorkflowTrigger({
          eventId: "ev-delay-1",
          workspaceId: ws,
          triggerType: "inbound_message",
          occurredAt: now,
          contactId: "c-delay",
          text: "send demo",
          isFirstMessage: true,
        });
        assert.strictEqual(started.length, 1);
        assert.strictEqual(started[0]?.status, "waiting");
        assert.strictEqual(started[0]?.waitingKind, "delay");
        assert.strictEqual(started[0]?.currentNodeId, "delay1");
        assert.deepStrictEqual(
          sentMessages.map((m) => m.text),
          ["Before delay"],
        );

        // Before resumeAt (5m < 10m): nothing due yet
        const early = yield* runDueWorkflowExecutions(DateTime.add(now, { minutes: 5 }));
        assert.strictEqual(early.length, 0);

        // At resumeAt (10m): must advance past delay1 -> send msg2 -> pause at delay2
        const firstDue = yield* runDueWorkflowExecutions(DateTime.add(now, { minutes: 10 }));
        assert.strictEqual(firstDue.length, 1);
        assert.strictEqual(firstDue[0]?.status, "waiting");
        assert.strictEqual(firstDue[0]?.waitingKind, "delay");
        assert.strictEqual(firstDue[0]?.currentNodeId, "delay2");
        assert.deepStrictEqual(
          sentMessages.map((m) => m.text),
          ["Before delay", "After first delay"],
        );

        // At second resumeAt (15m): concurrent due polls race on delay2; exactly one claims, sends msg3, and completes
        const delayGate = yield* Deferred.make<void>();
        let delayArrived = 0;
        const racedDelayStore = WorkflowStore.of({
          ...wfStore,
          getWorkflow: (id) =>
            Effect.gen(function* () {
              delayArrived += 1;
              if (delayArrived >= 2) {
                yield* Deferred.succeed(delayGate, undefined);
              } else {
                yield* Deferred.await(delayGate);
              }
              return yield* wfStore.getWorkflow(id);
            }),
        });
        const atSecondDue = DateTime.add(now, { minutes: 15 });
        const [secondDueA, secondDueB] = yield* Effect.all(
          [runDueWorkflowExecutions(atSecondDue), runDueWorkflowExecutions(atSecondDue)],
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(WorkflowStore, racedDelayStore));
        const secondDue = [...secondDueA, ...secondDueB];
        assert.strictEqual(secondDue.length, 1);
        assert.strictEqual(secondDue[0]?.status, "completed");
        assert.isNull(secondDue[0]?.currentNodeId);
        assert.deepStrictEqual(
          sentMessages.map((m) => m.text),
          ["Before delay", "After first delay", "After second delay"],
        );

        // Subsequent due polls must be a no-op
        const afterComplete = yield* runDueWorkflowExecutions(DateTime.add(now, { minutes: 30 }));
        assert.strictEqual(afterComplete.length, 0);
      }).pipe(Effect.provide(makeLayer({ sentMessages, announced })));
    },
  );

  it.effect(
    "executes at most one branch when inbound reply and timeout poll race on wait_for_reply",
    () => {
      const sentMessages: Array<AutomatedMessageRequest> = [];
      const announced: Array<AutomationFact> = [];
      const wfId = WorkflowId.make("wf-wfr-race");

      const raceSpec: WorkflowSpec = {
        name: "Wait-for-reply race guard",
        graph: {
          trigger: { type: "inbound_message", keywords: ["quote"] },
          nodes: [
            { id: "t1", type: "trigger" },
            { id: "msg1", type: "send_message", config: { text: "Want a quote?" } },
            {
              id: "wait1",
              type: "wait_for_reply",
              config: { saveAs: "answer", timeout: "1h" },
            },
            { id: "msgReply", type: "send_message", config: { text: "Reply: {{answer}}" } },
            { id: "msgTimeout", type: "send_message", config: { text: "Timed out" } },
            { id: "end1", type: "end" },
          ],
          edges: [
            { id: "e1", source: "t1", target: "msg1" },
            { id: "e2", source: "msg1", target: "wait1" },
            { id: "e3", source: "wait1", target: "msgReply", branch: "reply" },
            { id: "e4", source: "msgReply", target: "end1" },
            { id: "e5", source: "wait1", target: "msgTimeout", branch: "timeout" },
            { id: "e6", source: "msgTimeout", target: "end1" },
          ],
        },
      };

      return Effect.gen(function* () {
        const wfStore = yield* WorkflowStore;
        yield* wfStore.putWorkflow({
          workflowId: wfId,
          workspaceId: ws,
          name: raceSpec.name,
          description: null,
          triggerType: "inbound_message",
          status: "active",
          version: 1,
          spec: raceSpec,
          createdAt: now,
          updatedAt: now,
        });

        const started = yield* dispatchWorkflowTrigger({
          eventId: "ev-race-1",
          workspaceId: ws,
          triggerType: "inbound_message",
          occurredAt: now,
          contactId: "c-race",
          text: "need a quote",
          isFirstMessage: true,
        });
        assert.strictEqual(started.length, 1);
        assert.strictEqual(started[0]?.status, "waiting");

        // Synchronize both workers after listWaitingForReply / listDueExecutions so both observe status="waiting"
        const gate = yield* Deferred.make<void>();
        let arrived = 0;
        const racedStore = WorkflowStore.of({
          ...wfStore,
          getWorkflow: (id) =>
            Effect.gen(function* () {
              arrived += 1;
              if (arrived >= 2) {
                yield* Deferred.succeed(gate, undefined);
              } else {
                yield* Deferred.await(gate);
              }
              return yield* wfStore.getWorkflow(id);
            }),
        });

        const atTimeout = DateTime.add(now, { hours: 1 });
        const [replyResumed, timeoutResumed] = yield* Effect.all(
          [
            resumeWaitingWorkflowsForReply({
              workspaceId: ws,
              contactId: "c-race",
              text: "Yes please",
              now: atTimeout,
            }),
            runDueWorkflowExecutions(atTimeout),
          ],
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(WorkflowStore, racedStore));

        // Exactly one branch must win and execute
        assert.strictEqual(replyResumed.length + timeoutResumed.length, 1);
        const texts = sentMessages.map((m) => m.text);
        assert.strictEqual(texts.length, 2);
        const ranReply = texts.includes("Reply: Yes please");
        const ranTimeout = texts.includes("Timed out");
        assert.strictEqual(ranReply !== ranTimeout, true);

        const stored = yield* wfStore.getExecution(started[0]!.executionId);
        assert.strictEqual(stored?.status, "completed");
      }).pipe(Effect.provide(makeLayer({ sentMessages, announced })));
    },
  );
});
