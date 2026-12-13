import { assert, describe, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { AdRuleActivityId, AdRuleId } from "peal-domain-automations/AdRule/AdRule.id";
import { AdRuleStore, MemoryAdRuleStore } from "peal-domain-automations/AdRule/AdRuleStore";
import { ApprovalId } from "peal-domain-automations/Approval/Approval.id";
import { ApprovalStore, MemoryApprovalStore } from "peal-domain-automations/Approval/ApprovalStore";
import { AutomationId } from "peal-domain-automations/Automation/Automation.id";
import {
  AutomationIndex,
  MemoryAutomationIndex,
} from "peal-domain-automations/Automation/AutomationIndex";
import { Contacts, MemoryContacts } from "peal-domain-automations/Ports/Contacts";
import { RunId } from "peal-domain-automations/Run/Run.id";
import { MemoryRunStore, RunStore } from "peal-domain-automations/Run/RunStore";
import { enrollmentIdOf, SequenceId } from "peal-domain-automations/Sequence/Sequence.id";
import { MemorySequenceStore, SequenceStore } from "peal-domain-automations/Sequence/SequenceStore";
import { TemplateId } from "peal-domain-automations/Template/Template.id";
import { MemoryTemplateStore, TemplateStore } from "peal-domain-automations/Template/TemplateStore";
import { ExecutionId, WorkflowId } from "peal-domain-automations/Workflow/Workflow.id";
import { MemoryWorkflowStore, WorkflowStore } from "peal-domain-automations/Workflow/WorkflowStore";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DrizzleAutomationsStores } from "../../src/Automations/DrizzleStores.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// Every automations store port run against both memory and Postgres (Drizzle).
// Synthetic ids and data only.

type Stores =
  | AutomationIndex
  | SequenceStore
  | WorkflowStore
  | AdRuleStore
  | ApprovalStore
  | TemplateStore
  | RunStore
  | Contacts;

const implementations: ReadonlyArray<readonly [string, Layer.Layer<Stores>, boolean]> = [
  [
    "memory",
    Layer.suspend(() =>
      Layer.mergeAll(
        MemoryAutomationIndex,
        MemorySequenceStore,
        MemoryWorkflowStore,
        MemoryAdRuleStore,
        MemoryApprovalStore,
        MemoryTemplateStore,
        MemoryRunStore,
        MemoryContacts,
      ),
    ),
    true,
  ],
  ["drizzle", DrizzleAutomationsStores(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

const at = (iso: string) => DateTime.makeUnsafe(iso);

for (const [name, stores, available] of implementations) {
  describe.skipIf(!available)(
    `the automations' stores: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(stores)((it) => {
        it.effect(
          "AutomationIndex puts, filters by kind/status/event/schedule, pages, and erases workspace",
          () =>
            Effect.gen(function* () {
              const index = yield* AutomationIndex;
              const n = unique();
              const ws = WorkspaceId.make(`ws-auto-${n}`);
              const a1 = AutomationId.make(`auto-ev-${n}`);
              const a2 = AutomationId.make(`auto-sc-${n}`);
              const now = at("2026-12-05T10:00:00Z");

              yield* index.put({
                automationId: a1,
                workspaceId: ws,
                name: "Event rule",
                description: null,
                kind: "event",
                status: "active",
                version: 1,
                eventType: "post.failed",
                scheduleInterval: null,
                spec: {
                  name: "Event rule",
                  kind: "event",
                  trigger: { type: "event", event: "post.failed" },
                  steps: [
                    {
                      type: "notify.send",
                      channel: "email",
                      target: "ops@example.com",
                      message: "Failed",
                    },
                  ],
                },
                createdAt: now,
                updatedAt: now,
              });
              yield* index.put({
                automationId: a2,
                workspaceId: ws,
                name: "Schedule rule",
                description: null,
                kind: "schedule",
                status: "active",
                version: 1,
                eventType: null,
                scheduleInterval: "1h",
                spec: {
                  name: "Schedule rule",
                  kind: "schedule",
                  trigger: {
                    type: "schedule",
                    every: "1h",
                    subjects: { each: "post", publishedWithin: "24h" },
                  },
                  steps: [
                    {
                      type: "notify.send",
                      channel: "email",
                      target: "ops@example.com",
                      message: "Viral",
                    },
                  ],
                },
                createdAt: at("2026-12-05T10:01:00Z"),
                updatedAt: at("2026-12-05T10:01:00Z"),
              });

              const activeEvents = yield* index.listActiveByEvent(ws, "post.failed");
              assert.strictEqual(activeEvents.length, 1);
              assert.strictEqual(activeEvents[0]?.automationId, a1);

              const scheduled = yield* index.listActiveScheduled;
              assert.isTrue(scheduled.some((row) => row.automationId === a2));

              const page = yield* index.page({
                workspaceId: ws,
                kind: Option.none(),
                status: Option.some("active"),
                after: Option.none(),
                take: 1,
              });
              assert.strictEqual(page.entries.length, 1);
              assert.isNotNull(page.cursor);

              const page2 = yield* index.page({
                workspaceId: ws,
                kind: Option.none(),
                status: Option.some("active"),
                after: Option.fromNullishOr(page.cursor),
                take: 1,
              });
              assert.strictEqual(page2.entries.length, 1);
              assert.notStrictEqual(page2.entries[0]?.automationId, page.entries[0]?.automationId);

              yield* index.removeWorkspace(ws);
              const afterErase = yield* index.get(a1);
              assert.isNull(afterErase);
            }),
        );

        it.effect(
          "RunStore records runs, checks, actions, cooldowns, daily caps, automated outputs, and erases workspace",
          () =>
            Effect.gen(function* () {
              const store = yield* RunStore;
              const n = unique();
              const ws = WorkspaceId.make(`ws-runs-${n}`);
              const autoId = AutomationId.make(`auto-r-${n}`);
              const runId = RunId.make(`run-${n}`);
              const now = at("2026-12-05T12:00:00Z");

              yield* store.putRun({
                runId,
                automationId: autoId,
                workspaceId: ws,
                kind: "event",
                triggerType: "post.failed",
                eventId: `evt-${n}`,
                subjectId: `post-${n}`,
                status: "succeeded",
                metered: true,
                startedAt: now,
                finishedAt: now,
                errorCode: null,
                steps: [
                  {
                    stepIndex: 0,
                    stepType: "notify.send",
                    status: "succeeded",
                    actionId: `act-${n}`,
                    errorCode: null,
                  },
                ],
              });

              const fetched = yield* store.getRun(runId);
              assert.isNotNull(fetched);
              assert.strictEqual(fetched?.status, "succeeded");

              yield* store.recordCheck({
                checkId: `chk-${n}`,
                automationId: autoId,
                workspaceId: ws,
                subjectId: `post-${n}`,
                matched: true,
                reason: null,
                checkedAt: now,
              });
              const checksPage = yield* store.pageChecks({
                workspaceId: ws,
                automationId: autoId,
                after: Option.none(),
                take: 10,
              });
              assert.strictEqual(checksPage.entries.length, 1);

              yield* store.recordAction({
                actionId: `act-${n}`,
                runId,
                automationId: autoId,
                workspaceId: ws,
                stepType: "notify.send",
                status: "succeeded",
                subjectId: `post-${n}`,
                errorCode: null,
                executedAt: now,
              });
              const actionsPage = yield* store.pageActions({
                workspaceId: ws,
                automationId: Option.some(autoId),
                after: Option.none(),
                take: 10,
              });
              assert.strictEqual(actionsPage.entries.length, 1);

              const daily = yield* store.countActionsOnDay({
                workspaceId: ws,
                automationId: autoId,
                dayUtc: "2026-12-05",
              });
              assert.strictEqual(daily, 1);

              yield* store.markCooldown({
                workspaceId: ws,
                automationId: autoId,
                subjectKey: `post-${n}`,
                at: now,
              });
              const lastCd = yield* store.lastCooldownAt({
                automationId: autoId,
                subjectKey: `post-${n}`,
              });
              assert.isNotNull(lastCd);

              yield* store.markAutomatedOutput({
                workspaceId: ws,
                outputId: `msg-${n}`,
                at: now,
              });
              const recordedOutput = yield* store.isAutomatedOutput(ws, `msg-${n}`);
              assert.isTrue(recordedOutput);

              yield* store.removeWorkspace(ws);
              const erasedRun = yield* store.getRun(runId);
              assert.isNull(erasedRun);
              const erasedOutput = yield* store.isAutomatedOutput(ws, `msg-${n}`);
              assert.isFalse(erasedOutput);
            }),
        );

        it.effect("Contacts port manages tags, custom fields, and workspace erasure", () =>
          Effect.gen(function* () {
            const contactsPort = yield* Contacts;
            const n = unique();
            const ws = WorkspaceId.make(`ws-ct-${n}`);
            const cid = `contact-${n}`;

            yield* contactsPort.addTag(ws, cid, "vip");
            yield* contactsPort.setField(ws, cid, "tier", "gold");
            const found = yield* contactsPort.getContact(ws, cid);
            assert.isNotNull(found);
            assert.isTrue(found?.tags.includes("vip"));
            assert.strictEqual(found?.fields["tier"], "gold");

            yield* contactsPort.removeTag(ws, cid, "vip");
            const afterRemove = yield* contactsPort.getContact(ws, cid);
            assert.isFalse(afterRemove?.tags.includes("vip"));

            yield* contactsPort.removeWorkspace(ws);
            const erased = yield* contactsPort.getContact(ws, cid);
            assert.isNull(erased);
          }),
        );

        it.effect(
          "SequenceStore puts/pages sequences & enrollments, lists due enrollments & active contact enrollments, and erases workspace",
          () =>
            Effect.gen(function* () {
              const store = yield* SequenceStore;
              const n = unique();
              const ws = WorkspaceId.make(`ws-seq-${n}`);
              const seqId = SequenceId.make(`seq-${n}`);
              const now = at("2026-12-05T12:00:00Z");

              yield* store.putSequence({
                sequenceId: seqId,
                workspaceId: ws,
                name: "Onboarding",
                description: null,
                status: "active",
                version: 1,
                spec: {
                  name: "Onboarding",
                  stopOn: ["reply"],
                  steps: [{ after: "0m", channel: "dm", text: "Hello!" }],
                },
                createdAt: now,
                updatedAt: now,
              });

              const fetchedSeq = yield* store.getSequence(seqId);
              assert.strictEqual(fetchedSeq?.name, "Onboarding");

              const enrId = enrollmentIdOf(seqId, `c-${n}`);
              yield* store.putEnrollment({
                enrollmentId: enrId,
                workspaceId: ws,
                sequenceId: seqId,
                contactId: `c-${n}`,
                socialAccountId: "sa-1",
                conversationId: "conv-1",
                platform: "whatsapp",
                status: "active",
                currentStepIndex: 0,
                totalSteps: 1,
                nextDueAt: now,
                stopReason: null,
                enrolledAt: now,
                updatedAt: now,
              });

              const due = yield* store.listDueEnrollments(at("2026-12-05T12:05:00Z"), 50);
              assert.isTrue(due.some((row) => row.enrollmentId === enrId));

              // Atomic due-enrollment claim rejects mismatched cycle/step/dueAt and allows one winner
              const claimNow = at("2026-12-05T12:05:00Z");
              const leaseUntil = at("2026-12-05T12:06:00Z");
              const wrongCycle = yield* store.claimDueEnrollment({
                enrollmentId: enrId,
                expectedCycle: 2,
                expectedStepIndex: 0,
                expectedNextDueAt: now,
                leaseUntil,
                now: claimNow,
              });
              assert.isNull(wrongCycle);
              const wrongStep = yield* store.claimDueEnrollment({
                enrollmentId: enrId,
                expectedCycle: 1,
                expectedStepIndex: 1,
                expectedNextDueAt: now,
                leaseUntil,
                now: claimNow,
              });
              assert.isNull(wrongStep);
              const wrongDueAt = yield* store.claimDueEnrollment({
                enrollmentId: enrId,
                expectedCycle: 1,
                expectedStepIndex: 0,
                expectedNextDueAt: at("2026-12-05T12:01:00Z"),
                leaseUntil,
                now: claimNow,
              });
              assert.isNull(wrongDueAt);
              const tooEarly = yield* store.claimDueEnrollment({
                enrollmentId: enrId,
                expectedCycle: 1,
                expectedStepIndex: 0,
                expectedNextDueAt: now,
                leaseUntil,
                now: at("2026-12-05T11:59:00Z"),
              });
              assert.isNull(tooEarly);

              const claims = yield* Effect.all(
                [
                  store.claimDueEnrollment({
                    enrollmentId: enrId,
                    expectedCycle: 1,
                    expectedStepIndex: 0,
                    expectedNextDueAt: now,
                    leaseUntil,
                    now: claimNow,
                  }),
                  store.claimDueEnrollment({
                    enrollmentId: enrId,
                    expectedCycle: 1,
                    expectedStepIndex: 0,
                    expectedNextDueAt: now,
                    leaseUntil,
                    now: claimNow,
                  }),
                ],
                { concurrency: "unbounded" },
              );
              const winners = claims.filter((row) => row !== null);
              assert.strictEqual(winners.length, 1);
              assert.strictEqual(winners[0]?.cycle, 1);
              assert.strictEqual(
                winners[0]?.nextDueAt ? DateTime.toEpochMillis(winners[0].nextDueAt) : undefined,
                DateTime.toEpochMillis(leaseUntil),
              );

              // While leased into the future, enrollment is no longer due at claimNow
              const dueWhileLeased = yield* store.listDueEnrollments(claimNow, 50);
              assert.isFalse(dueWhileLeased.some((row) => row.enrollmentId === enrId));

              // Completing cycle 1 prevents same-cycle regression back to active, while cycle 2 re-enrolls cleanly
              yield* store.putEnrollment({
                enrollmentId: enrId,
                workspaceId: ws,
                sequenceId: seqId,
                contactId: `c-${n}`,
                socialAccountId: "sa-1",
                conversationId: "conv-1",
                platform: "whatsapp",
                status: "completed",
                cycle: 1,
                currentStepIndex: 1,
                totalSteps: 1,
                nextDueAt: null,
                stopReason: null,
                enrolledAt: now,
                updatedAt: claimNow,
              });
              yield* store.putEnrollment({
                enrollmentId: enrId,
                workspaceId: ws,
                sequenceId: seqId,
                contactId: `c-${n}`,
                socialAccountId: "sa-1",
                conversationId: "conv-1",
                platform: "whatsapp",
                status: "active",
                cycle: 1,
                currentStepIndex: 0,
                totalSteps: 1,
                nextDueAt: now,
                stopReason: null,
                enrolledAt: now,
                updatedAt: claimNow,
              });
              assert.strictEqual((yield* store.getEnrollment(enrId))?.status, "completed");

              const reenrolledAt = at("2026-12-05T12:10:00Z");
              yield* store.putEnrollment({
                enrollmentId: enrId,
                workspaceId: ws,
                sequenceId: seqId,
                contactId: `c-${n}`,
                socialAccountId: "sa-1",
                conversationId: "conv-1",
                platform: "whatsapp",
                status: "active",
                cycle: 2,
                currentStepIndex: 0,
                totalSteps: 1,
                nextDueAt: reenrolledAt,
                stopReason: null,
                enrolledAt: reenrolledAt,
                updatedAt: reenrolledAt,
              });
              const cycle2Row = yield* store.getEnrollment(enrId);
              assert.strictEqual(cycle2Row?.status, "active");
              assert.strictEqual(cycle2Row?.cycle, 2);
              assert.strictEqual(cycle2Row?.currentStepIndex, 0);

              const byContact = yield* store.listActiveEnrollmentsForContact(ws, `c-${n}`);
              assert.strictEqual(byContact.length, 1);

              yield* store.removeWorkspace(ws);
              const erasedSeq = yield* store.getSequence(seqId);
              assert.isNull(erasedSeq);
              const erasedEnr = yield* store.getEnrollment(enrId);
              assert.isNull(erasedEnr);
            }),
        );

        it.effect(
          "WorkflowStore puts/pages workflows, executions, events, waiting/due lookups, referral dedupe, and erases workspace",
          () =>
            Effect.gen(function* () {
              const store = yield* WorkflowStore;
              const n = unique();
              const ws = WorkspaceId.make(`ws-wf-${n}`);
              const wfId = WorkflowId.make(`wf-${n}`);
              const execId = ExecutionId.make(`wfx-${n}`);
              const now = at("2026-12-05T14:00:00Z");

              yield* store.putWorkflow({
                workflowId: wfId,
                workspaceId: ws,
                name: "Support triage",
                description: null,
                triggerType: "inbound_message",
                status: "active",
                version: 1,
                spec: {
                  name: "Support triage",
                  graph: {
                    trigger: { type: "inbound_message", keywords: ["help"] },
                    nodes: [
                      { id: "n1", type: "trigger" },
                      { id: "n2", type: "end" },
                    ],
                    edges: [{ id: "e1", source: "n1", target: "n2" }],
                  },
                },
                createdAt: now,
                updatedAt: now,
              });

              const active = yield* store.listActiveByTrigger(ws, "inbound_message");
              assert.strictEqual(active.length, 1);
              assert.strictEqual(active[0]?.workflowId, wfId);

              yield* store.putExecution({
                executionId: execId,
                workspaceId: ws,
                workflowId: wfId,
                workflowVersion: 1,
                triggerType: "inbound_message",
                contactId: `c-${n}`,
                status: "waiting",
                testMode: false,
                currentNodeId: "n1",
                waitingKind: "wait_for_reply",
                waitingSaveAs: "answer",
                resumeAt: at("2026-12-05T15:00:00Z"),
                variables: { lastMessage: "help" },
                stepsExecuted: 1,
                errorCode: null,
                startedAt: now,
                finishedAt: null,
              });

              const waiting = yield* store.listWaitingForReply(ws, `c-${n}`);
              assert.strictEqual(waiting.length, 1);

              const due = yield* store.listDueExecutions(at("2026-12-05T15:05:00Z"), 50);
              assert.isTrue(due.some((row) => row.executionId === execId));

              // Atomic claim rejects mismatched waitingKind / node / steps, and allows at most one concurrent winner
              const wrongKind = yield* store.claimWaitingExecution(execId, "delay");
              assert.isNull(wrongKind);
              const wrongNode = yield* store.claimWaitingExecution(execId, "wait_for_reply", {
                currentNodeId: "other-node",
              });
              assert.isNull(wrongNode);
              const wrongSteps = yield* store.claimWaitingExecution(execId, "wait_for_reply", {
                stepsExecuted: 99,
              });
              assert.isNull(wrongSteps);

              const claims = yield* Effect.all(
                [
                  store.claimWaitingExecution(execId, "wait_for_reply", {
                    currentNodeId: "n1",
                    stepsExecuted: 1,
                  }),
                  store.claimWaitingExecution(execId, "wait_for_reply", {
                    currentNodeId: "n1",
                    stepsExecuted: 1,
                  }),
                ],
                { concurrency: "unbounded" },
              );
              const winners = claims.filter((row) => row !== null);
              assert.strictEqual(winners.length, 1);
              assert.strictEqual(winners[0]?.status, "running");
              assert.isNull(winners[0]?.waitingKind);
              assert.isNull(winners[0]?.waitingSaveAs);
              assert.isNull(winners[0]?.resumeAt);
              const secondClaim = yield* store.claimWaitingExecution(execId, "wait_for_reply");
              assert.isNull(secondClaim);

              yield* store.appendExecutionEvent({
                eventId: `ev-${n}`,
                executionId: execId,
                workspaceId: ws,
                workflowId: wfId,
                seq: 1,
                nodeId: "n1",
                nodeType: "trigger",
                status: "entered",
                branch: null,
                detail: null,
                at: now,
              });
              const events = yield* store.listExecutionEvents(execId);
              assert.strictEqual(events.length, 1);

              yield* store.markReferral({
                workspaceId: ws,
                workflowId: wfId,
                contactId: `c-${n}`,
                referralKey: "promo-1",
                at: now,
              });
              const lastRef = yield* store.lastReferralAt({
                workflowId: wfId,
                contactId: `c-${n}`,
                referralKey: "promo-1",
              });
              assert.isNotNull(lastRef);

              yield* store.removeWorkspace(ws);
              const erasedWorkflow = yield* store.getWorkflow(wfId);
              assert.isNull(erasedWorkflow);
              const erasedExecution = yield* store.getExecution(execId);
              assert.isNull(erasedExecution);
              assert.strictEqual((yield* store.listExecutionEvents(execId)).length, 0);
            }),
        );

        it.effect(
          "AdRuleStore puts/pages ad rules & activity, sums daily raises, and erases workspace",
          () =>
            Effect.gen(function* () {
              const store = yield* AdRuleStore;
              const n = unique();
              const ws = WorkspaceId.make(`ws-adr-${n}`);
              const ruleId = AdRuleId.make(`adr-${n}`);
              const actId = AdRuleActivityId.make(`adact-${n}`);
              const now = at("2026-12-05T15:00:00Z");

              yield* store.putRule({
                ruleId,
                workspaceId: ws,
                adAccountId: "adacct-1",
                level: "campaign",
                name: "Scale winners",
                description: null,
                status: "active",
                version: 1,
                spec: {
                  name: "Scale winners",
                  adAccountId: "adacct-1",
                  level: "campaign",
                  every: "1h",
                  lookback: "7d",
                  action: { type: "rebudget", mode: "percent", delta: 15 },
                },
                createdAt: now,
                updatedAt: now,
              });

              const active = yield* store.listActiveRules;
              assert.isTrue(active.some((r) => r.ruleId === ruleId));

              yield* store.putActivity({
                activityId: actId,
                workspaceId: ws,
                ruleId,
                adAccountId: "adacct-1",
                objectId: "camp-1",
                level: "campaign",
                action: "rebudget",
                status: "applied",
                previousState: { status: "active", budgetAmount: 1000 },
                appliedState: { status: "active", budgetAmount: 1150 },
                budgetRaiseAmount: 150,
                budgetRaisePercent: 15,
                reason: null,
                executedAt: now,
                undoneAt: null,
              });

              const raises = yield* store.sumDailyRaises({
                workspaceId: ws,
                adAccountId: "adacct-1",
                dayUtc: "2026-12-05",
              });
              assert.strictEqual(raises.totalAmount, 150);
              assert.strictEqual(raises.totalPercent, 15);

              yield* store.removeWorkspace(ws);
              const erasedRule = yield* store.getRule(ruleId);
              assert.isNull(erasedRule);
              const erasedActivity = yield* store.getActivity(actId);
              assert.isNull(erasedActivity);
            }),
        );

        it.effect(
          "ApprovalStore and TemplateStore manage approvals, expirations, built-in/custom templates, and workspace erasure",
          () =>
            Effect.gen(function* () {
              const apprStore = yield* ApprovalStore;
              const tplStore = yield* TemplateStore;
              const n = unique();
              const ws = WorkspaceId.make(`ws-at-${n}`);
              const apprId = ApprovalId.make(`appr-${n}`);
              const tplId = TemplateId.make(`tpl-${n}`);
              const now = at("2026-12-05T16:00:00Z");

              yield* apprStore.putApproval({
                approvalId: apprId,
                workspaceId: ws,
                automationId: AutomationId.make(`auto-${n}`),
                runId: RunId.make(`run-${n}`),
                stepIndex: 0,
                actionType: "ads.boost_post",
                title: "Approve boost",
                summary: null,
                status: "pending",
                decidedBy: null,
                decisionReason: null,
                remainingSteps: [],
                facts: {},
                subjectId: "post-1",
                expiresAt: at("2026-12-05T17:00:00Z"),
                decidedAt: null,
                createdAt: now,
              });

              const expired = yield* apprStore.listExpiredPending(at("2026-12-05T18:00:00Z"), 50);
              assert.isTrue(expired.some((a) => a.approvalId === apprId));

              yield* tplStore.putTemplate({
                templateId: tplId,
                workspaceId: ws,
                builtIn: false,
                name: "Custom alert",
                description: null,
                category: "alerts",
                kind: "event",
                spec: { name: "Alert" },
                tags: ["ops"],
                createdAt: now,
                updatedAt: now,
              });
              const page = yield* tplStore.pageTemplates({
                workspaceId: ws,
                kind: Option.none(),
                category: Option.none(),
                includeBuiltIn: true,
                after: Option.none(),
                take: 20,
              });
              assert.isTrue(page.entries.some((t) => t.templateId === tplId));
              assert.isTrue(page.entries.some((t) => t.builtIn));

              yield* apprStore.removeWorkspace(ws);
              yield* tplStore.removeWorkspace(ws);
              const erasedApproval = yield* apprStore.getApproval(apprId);
              assert.isNull(erasedApproval);
              const erasedTemplate = yield* tplStore.getTemplate(ws, tplId);
              assert.isNull(erasedTemplate);
            }),
        );

        it.effect(
          "RunStore and ApprovalStore enforce insert-if-absent, monotonic status transitions, and atomic claimRunForResume",
          () =>
            Effect.gen(function* () {
              const runStore = yield* RunStore;
              const apprStore = yield* ApprovalStore;
              const n = unique();
              const ws = WorkspaceId.make(`ws-mono-${n}`);
              const autoId = AutomationId.make(`auto-mono-${n}`);
              const runId = RunId.make(`run-mono-${n}`);
              const apprId = ApprovalId.make(`appr-mono-${n}`);
              const otherApprId = ApprovalId.make(`appr-other-${n}`);
              const now = at("2026-12-05T16:00:00Z");

              yield* runStore.insertRunIfAbsent({
                runId,
                automationId: autoId,
                workspaceId: ws,
                kind: "event",
                triggerType: "post.failed",
                eventId: `evt-mono-${n}`,
                subjectId: `post-mono-${n}`,
                status: "running",
                metered: true,
                startedAt: now,
                finishedAt: null,
                errorCode: null,
                steps: [],
              });

              const waitingSteps = [
                {
                  stepIndex: 0,
                  stepType: "notify.send",
                  status: "succeeded" as const,
                  actionId: `act-mono-${n}`,
                  errorCode: null,
                },
                {
                  stepIndex: 1,
                  stepType: "approval.request",
                  status: "waiting_approval" as const,
                  actionId: apprId,
                  errorCode: null,
                },
              ];
              yield* runStore.putRun({
                runId,
                automationId: autoId,
                workspaceId: ws,
                kind: "event",
                triggerType: "post.failed",
                eventId: `evt-mono-${n}`,
                subjectId: `post-mono-${n}`,
                status: "waiting_approval",
                metered: true,
                startedAt: now,
                finishedAt: null,
                errorCode: null,
                steps: waitingSteps,
              });

              // Late RunStarted flush must NOT regress waiting_approval or wipe steps
              yield* runStore.insertRunIfAbsent({
                runId,
                automationId: autoId,
                workspaceId: ws,
                kind: "event",
                triggerType: "post.failed",
                eventId: `evt-mono-${n}`,
                subjectId: `post-mono-${n}`,
                status: "running",
                metered: true,
                startedAt: now,
                finishedAt: null,
                errorCode: null,
                steps: [],
              });
              const afterLateStart = yield* runStore.getRun(runId);
              assert.strictEqual(afterLateStart?.status, "waiting_approval");
              assert.strictEqual(afterLateStart?.steps.length, 2);

              // Wrong approvalId cannot claim the run
              const wrongClaim = yield* runStore.claimRunForResume({
                runId,
                approvalId: otherApprId,
              });
              assert.isNull(wrongClaim);

              // Matching approvalId claims atomically once; second claim returns null
              const firstClaim = yield* runStore.claimRunForResume({ runId, approvalId: apprId });
              assert.isNotNull(firstClaim);
              assert.strictEqual(firstClaim?.status, "running");
              assert.strictEqual(firstClaim?.steps.length, 2);

              const secondClaim = yield* runStore.claimRunForResume({ runId, approvalId: apprId });
              assert.isNull(secondClaim);

              // Finalize as succeeded; a late skipped write must not overwrite terminal status
              yield* runStore.putRun({
                ...firstClaim!,
                status: "succeeded",
                finishedAt: now,
              });
              yield* runStore.putRun({
                ...firstClaim!,
                status: "skipped",
                errorCode: "approval_expired",
                finishedAt: now,
              });
              const finalRun = yield* runStore.getRun(runId);
              assert.strictEqual(finalRun?.status, "succeeded");
              assert.isNull(finalRun?.errorCode);

              // ApprovalStore monotonic transitions & insertApprovalIfAbsent
              const baseAppr = {
                approvalId: apprId,
                workspaceId: ws,
                automationId: autoId,
                runId,
                stepIndex: 1,
                actionType: "notify.send",
                title: "Approve alert",
                summary: "Summary",
                status: "pending" as const,
                decidedBy: null,
                decisionReason: null,
                remainingSteps: [],
                facts: {},
                subjectId: `post-mono-${n}`,
                expiresAt: at("2026-12-05T17:00:00Z"),
                decidedAt: null,
                createdAt: now,
              };
              yield* apprStore.insertApprovalIfAbsent(baseAppr);
              yield* apprStore.putApproval({
                ...baseAppr,
                status: "approved",
                decisionReason: "Looks good",
                decidedAt: now,
              });
              // Same-status update fills in decidedBy without losing decisionReason
              yield* apprStore.putApproval({
                ...baseAppr,
                status: "approved",
                decidedBy: "user-approver",
                decisionReason: null,
                decidedAt: at("2026-12-05T16:05:00Z"),
              });
              // Late ApprovalRequested or stale expire must never revert approved
              yield* apprStore.insertApprovalIfAbsent(baseAppr);
              yield* apprStore.putApproval({ ...baseAppr, status: "pending" });
              yield* apprStore.putApproval({ ...baseAppr, status: "expired", decidedAt: now });

              const finalAppr = yield* apprStore.getApproval(apprId);
              assert.strictEqual(finalAppr?.status, "approved");
              assert.strictEqual(finalAppr?.decidedBy, "user-approver");
              assert.strictEqual(finalAppr?.decisionReason, "Looks good");

              yield* runStore.removeWorkspace(ws);
              yield* apprStore.removeWorkspace(ws);
            }),
        );
      });
    },
  );
}
