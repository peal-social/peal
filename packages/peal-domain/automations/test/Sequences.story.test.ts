import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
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
import { dispatchAutomationEvent } from "../src/Engine.ts";
import { InternalApi } from "../src/InternalApi.api.ts";
import { MemberApi } from "../src/MemberApi.api.ts";
import { Actions, type AutomatedMessageRequest } from "../src/Ports/Actions.ts";
import { AdsActions } from "../src/Ports/AdsActions.ts";
import { NoopApprovalsPort } from "../src/Ports/Approvals.ts";
import { Contacts, MemoryContacts } from "../src/Ports/Contacts.ts";
import { Metering } from "../src/Ports/Metering.ts";
import { Triggers } from "../src/Ports/Triggers.ts";
import type { AutomationSpec } from "../src/RuleSpec.ts";
import { MemoryRunStore } from "../src/Run/RunStore.ts";
import { enrollmentIdOf, SequenceId } from "../src/Sequence/Sequence.id.ts";
import type { SequenceSpec } from "../src/Sequence/SequenceSpec.ts";
import { MemorySequenceStore, SequenceStore } from "../src/Sequence/SequenceStore.ts";
import {
  computeNextDueAt,
  enrollContactFromAutomation,
  runDueSequenceSteps,
} from "../src/SequenceEngine.ts";
import { MemoryTemplateStore } from "../src/Template/TemplateStore.ts";
import { MemoryWorkflowStore } from "../src/Workflow/WorkflowStore.ts";

const ws = WorkspaceId.make("ws-seq-1");
const user = UserId.make("user-owner");
const now = DateTime.makeUnsafe("2026-12-05T12:00:00Z");

const makeTestLayer = (opts: {
  readonly sentMessages: Array<AutomatedMessageRequest>;
  readonly claimedRunIds?: Array<string>;
  readonly lastInboundAt?: string | null;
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
    NoopApprovalsPort,
    opts.lastInboundAt === undefined
      ? MemoryContacts
      : Layer.succeed(
          Contacts,
          Contacts.of({
            getContact: (_, contactId) =>
              Effect.succeed({
                contactId,
                tags: ["lead"],
                fields: { plan: "starter" },
                socialAccountId: "sa-wa-1",
                conversationId: `conv:${contactId}`,
                platform: "whatsapp",
                lastInboundAt: opts.lastInboundAt ?? null,
              }),
            addTag: () => Effect.void,
            removeTag: () => Effect.void,
            setField: () => Effect.void,
            removeWorkspace: () => Effect.void,
          }),
        ),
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
        runAiStep: () => Effect.succeed({ output: "ok" }),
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
        hasCommentAutomationPriority: () => Effect.succeed(false),
        recentSampleFacts: () => Effect.succeed(null),
      }),
    ),
    Layer.succeed(
      Metering,
      Metering.of({
        checkAllowance: () => Effect.succeed({ _tag: "Allowed" }),
        claimRun: (req) =>
          Effect.sync(() => {
            opts.claimedRunIds?.push(req.runId);
            return { _tag: "Allowed" as const };
          }),
      }),
    ),
  );

  return clients.pipe(Layer.provideMerge(ports));
};

describe("Drip Sequences engine", () => {
  it.effect(
    "rejects HUMAN_AGENT tag, runs timed steps (0m, 1d), stops on inbound reply, and integrates with enroll_sequence",
    () => {
      const sentMessages: Array<AutomatedMessageRequest> = [];
      const seqId = SequenceId.make("seq-onboarding-1");
      const validSpec: SequenceSpec = {
        name: "Onboarding drip",
        stopOn: ["reply"],
        steps: [
          { after: "0m", channel: "dm", text: "Welcome {{contact.fields.plan}}!" },
          {
            after: "1d",
            channel: "whatsapp_template",
            template: { name: "followup_day1", language: "en_US", parameters: ["Starter"] },
          },
        ],
      };

      return Effect.gen(function* () {
        const api = yield* MemberApi.Client;
        const seqStore = yield* SequenceStore;
        const autoIndex = yield* AutomationIndex;

        // 1. HUMAN_AGENT tag must be rejected at creation
        const rejected = yield* api
          .CreateSequence(
            {
              sequenceId: SequenceId.make("seq-bad-tag"),
              workspaceId: ws,
              spec: {
                name: "Forbidden tag",
                steps: [{ after: "0m", text: "Hi", tag: "HUMAN_AGENT" }],
              },
            },
            { consistency: "strong" },
          )
          .pipe(Effect.flip);
        assert.strictEqual(rejected._tag, "InvalidSequenceSpec");

        // 2. Create active drip sequence
        yield* api.CreateSequence(
          { sequenceId: seqId, workspaceId: ws, spec: validSpec, activate: true },
          { consistency: "strong" },
        );
        yield* seqStore.putSequence({
          sequenceId: seqId,
          workspaceId: ws,
          name: validSpec.name,
          description: null,
          status: "active",
          version: 1,
          spec: validSpec,
          createdAt: now,
          updatedAt: now,
        });

        // 3. Enroll contact via automation `enroll_sequence` step
        const autoId = AutomationId.make("auto-enroll-1");
        const autoSpec: AutomationSpec = {
          name: "Enroll new commenters",
          kind: "event",
          trigger: { type: "event", event: "comment.received" },
          steps: [{ type: "enroll_sequence", sequenceId: seqId }],
        };
        yield* api.CreateAutomation(
          { automationId: autoId, workspaceId: ws, spec: autoSpec, activate: true },
          { consistency: "strong" },
        );
        yield* autoIndex.put({
          automationId: autoId,
          workspaceId: ws,
          kind: "event",
          name: autoSpec.name,
          description: null,
          status: "active",
          version: 1,
          eventType: "comment.received",
          scheduleInterval: null,
          spec: autoSpec,
          createdAt: now,
          updatedAt: now,
        });

        const dispatched = yield* dispatchAutomationEvent({
          eventId: "evt-c1",
          workspaceId: ws,
          type: "comment.received",
          occurredAt: now,
          resourceId: "comment-1",
          facts: { contact: { id: "contact-1" } },
        });
        assert.strictEqual(dispatched[0]?.status, "succeeded");

        // 4. Run due step 0 immediately (after: "0m")
        const tick0 = yield* runDueSequenceSteps(DateTime.add(now, { seconds: 10 }));
        assert.strictEqual(tick0.length, 1);
        assert.strictEqual(tick0[0]?.status, "sent");
        assert.strictEqual(sentMessages.length, 1);
        assert.strictEqual(sentMessages[0]?.text, "Welcome starter!");
        assert.strictEqual(sentMessages[0]?.automated, true);
        assert.strictEqual(sentMessages[0]?.humanAgent, false);

        // 5. Before 1d elapses, step 1 is not due yet
        const tickEarly = yield* runDueSequenceSteps(DateTime.add(now, { hours: 12 }));
        assert.strictEqual(tickEarly.length, 0);

        // 6. After 25h (>24h), WhatsApp approved template step 1 STILL sends cleanly!
        const tick1 = yield* runDueSequenceSteps(DateTime.add(now, { hours: 25 }));
        assert.strictEqual(tick1.length, 1);
        assert.strictEqual(tick1[0]?.status, "completed");
        assert.strictEqual(sentMessages.length, 2);
        assert.strictEqual(sentMessages[1]?.template?.name, "followup_day1");

        // 7. Enroll a second contact, send step 0, then simulate inbound reply -> stops enrollment!
        const enr2 = enrollmentIdOf(seqId, "contact-2");
        yield* api.EnrollContact(
          {
            enrollmentId: enr2,
            workspaceId: ws,
            sequenceId: seqId,
            contactId: "contact-2",
            nextDueAt: computeNextDueAt(now, "0m"),
            totalSteps: 2,
          },
          { consistency: "strong" },
        );
        yield* seqStore.putEnrollment({
          enrollmentId: enr2,
          workspaceId: ws,
          sequenceId: seqId,
          contactId: "contact-2",
          socialAccountId: "sa-wa-1",
          conversationId: "conv:contact-2",
          platform: "whatsapp",
          status: "active",
          currentStepIndex: 0,
          totalSteps: 2,
          nextDueAt: now,
          stopReason: null,
          enrolledAt: now,
          updatedAt: now,
        });

        yield* runDueSequenceSteps(now);
        assert.strictEqual(sentMessages.length, 3);

        // Contact replies -> must stop active enrollment because stopOn includes "reply"
        yield* dispatchAutomationEvent({
          eventId: "evt-reply-2",
          workspaceId: ws,
          type: "message.received",
          occurredAt: DateTime.add(now, { hours: 2 }),
          resourceId: "msg-in-2",
          facts: { contact: { id: "contact-2" }, message: { id: "msg-in-2" } },
        });

        const afterReply = yield* seqStore.getEnrollment(enr2);
        assert.strictEqual(afterReply?.status, "stopped");
        assert.strictEqual(afterReply?.stopReason, "contact_replied");

        // Advance past 1d: step 1 must NOT fire for stopped contact-2
        const tickAfterStop = yield* runDueSequenceSteps(DateTime.add(now, { hours: 30 }));
        assert.strictEqual(tickAfterStop.length, 0);
        assert.strictEqual(sentMessages.length, 3);
      }).pipe(
        Effect.provide(
          makeTestLayer({
            sentMessages,
            lastInboundAt: "2026-12-05T11:30:00Z",
          }),
        ),
      );
    },
  );

  it.effect("blocks non-template DMs outside the 24h platform window", () => {
    const sentMessages: Array<AutomatedMessageRequest> = [];
    const seqId = SequenceId.make("seq-window-1");
    const spec: SequenceSpec = {
      name: "Plain DM sequence",
      steps: [{ after: "0m", channel: "dm", text: "Ping!" }],
    };

    return Effect.gen(function* () {
      const api = yield* MemberApi.Client;
      const seqStore = yield* SequenceStore;

      yield* api.CreateSequence(
        { sequenceId: seqId, workspaceId: ws, spec, activate: true },
        { consistency: "strong" },
      );
      yield* seqStore.putSequence({
        sequenceId: seqId,
        workspaceId: ws,
        name: spec.name,
        description: null,
        status: "active",
        version: 1,
        spec,
        createdAt: now,
        updatedAt: now,
      });

      const enrId = enrollmentIdOf(seqId, "contact-old");
      yield* api.EnrollContact(
        {
          enrollmentId: enrId,
          workspaceId: ws,
          sequenceId: seqId,
          contactId: "contact-old",
          nextDueAt: now,
          totalSteps: 1,
        },
        { consistency: "strong" },
      );
      yield* seqStore.putEnrollment({
        enrollmentId: enrId,
        workspaceId: ws,
        sequenceId: seqId,
        contactId: "contact-old",
        socialAccountId: "sa-wa-1",
        conversationId: "conv:contact-old",
        platform: "whatsapp",
        status: "active",
        currentStepIndex: 0,
        totalSteps: 1,
        nextDueAt: now,
        stopReason: null,
        enrolledAt: now,
        updatedAt: now,
      });

      const res = yield* runDueSequenceSteps(now);
      assert.strictEqual(res[0]?.status, "skipped_window");
      assert.strictEqual(sentMessages.length, 0);
    }).pipe(
      Effect.provide(
        makeTestLayer({
          sentMessages,
          // Last inbound was 30 hours ago -> outside 24h window!
          lastInboundAt: "2026-12-04T06:00:00Z",
        }),
      ),
    );
  });

  it.effect(
    "re-enrolling a completed contact advances both Enrollment aggregate and SequenceStore with distinct cycle-scoped runIds",
    () => {
      const sentMessages: Array<AutomatedMessageRequest> = [];
      const claimedRunIds: Array<string> = [];
      const seqId = SequenceId.make("seq-reenroll-1");
      const spec: SequenceSpec = {
        name: "Single-step drip",
        steps: [{ after: "0m", channel: "dm", text: "Hello again!" }],
      };

      return Effect.gen(function* () {
        const api = yield* MemberApi.Client;
        const seqStore = yield* SequenceStore;

        yield* api.CreateSequence(
          { sequenceId: seqId, workspaceId: ws, spec, activate: true },
          { consistency: "strong" },
        );
        yield* seqStore.putSequence({
          sequenceId: seqId,
          workspaceId: ws,
          name: spec.name,
          description: null,
          status: "active",
          version: 1,
          spec,
          createdAt: now,
          updatedAt: now,
        });

        const enrId = enrollmentIdOf(seqId, "contact-reenroll");

        // Cycle 1: enroll and complete step 0
        const cycle1 = yield* enrollContactFromAutomation({
          workspaceId: ws,
          sequenceId: seqId,
          contactId: "contact-reenroll",
          now,
        });
        assert.strictEqual(cycle1.enrolled, true);
        if (cycle1.enrolled) assert.strictEqual(cycle1.alreadyActive, false);

        const tick1 = yield* runDueSequenceSteps(DateTime.add(now, { seconds: 10 }));
        assert.strictEqual(tick1.length, 1);
        assert.strictEqual(tick1[0]?.status, "completed");

        const afterCycle1 = yield* seqStore.getEnrollment(enrId);
        assert.strictEqual(afterCycle1?.status, "completed");
        assert.strictEqual(afterCycle1?.currentStepIndex, 1);

        // Cycle 2: re-enroll same contact and run step 0 again
        const cycle2At = DateTime.add(now, { minutes: 5 });
        const cycle2 = yield* enrollContactFromAutomation({
          workspaceId: ws,
          sequenceId: seqId,
          contactId: "contact-reenroll",
          now: cycle2At,
        });
        assert.strictEqual(cycle2.enrolled, true);
        if (cycle2.enrolled) assert.strictEqual(cycle2.alreadyActive, false);

        const tick2 = yield* runDueSequenceSteps(DateTime.add(cycle2At, { seconds: 10 }));
        assert.strictEqual(tick2.length, 1);
        assert.strictEqual(tick2[0]?.status, "completed");
        assert.strictEqual(sentMessages.length, 2);
        assert.strictEqual(claimedRunIds.length, 2);
        assert.notStrictEqual(claimedRunIds[0], claimedRunIds[1]);
        assert.notStrictEqual(sentMessages[0]?.runId, sentMessages[1]?.runId);

        const afterCycle2 = yield* seqStore.getEnrollment(enrId);
        assert.strictEqual(afterCycle2?.status, "completed");
        assert.strictEqual(afterCycle2?.currentStepIndex, 1);

        // Verify the Enrollment aggregate itself also transitioned to "completed" (not stuck active at step 0)
        const unenrollErr = yield* api
          .UnenrollContact(
            {
              enrollmentId: enrId,
              workspaceId: ws,
              sequenceId: seqId,
              contactId: "contact-reenroll",
            },
            { consistency: "strong" },
          )
          .pipe(Effect.flip);
        assert.strictEqual(unenrollErr._tag, "EnrollmentNotFound");

        // Cycle 3 re-enrollment must also succeed cleanly (alreadyActive === false)
        const cycle3 = yield* enrollContactFromAutomation({
          workspaceId: ws,
          sequenceId: seqId,
          contactId: "contact-reenroll",
          now: DateTime.add(cycle2At, { minutes: 5 }),
        });
        assert.strictEqual(cycle3.enrolled, true);
        if (cycle3.enrolled) assert.strictEqual(cycle3.alreadyActive, false);
      }).pipe(
        Effect.provide(
          makeTestLayer({
            sentMessages,
            claimedRunIds,
            lastInboundAt: "2026-12-05T11:30:00Z",
          }),
        ),
      );
    },
  );

  it.effect(
    "overlapping runDueSequenceSteps ticks only send step 0 once via atomic due-enrollment claim",
    () => {
      const sentMessages: Array<AutomatedMessageRequest> = [];
      const seqId = SequenceId.make("seq-race-1");
      const spec: SequenceSpec = {
        name: "Concurrent tick sequence",
        steps: [{ after: "0m", channel: "dm", text: "Once only!" }],
      };

      return Effect.gen(function* () {
        const api = yield* MemberApi.Client;
        const seqStore = yield* SequenceStore;

        yield* api.CreateSequence(
          { sequenceId: seqId, workspaceId: ws, spec, activate: true },
          { consistency: "strong" },
        );
        yield* seqStore.putSequence({
          sequenceId: seqId,
          workspaceId: ws,
          name: spec.name,
          description: null,
          status: "active",
          version: 1,
          spec,
          createdAt: now,
          updatedAt: now,
        });

        const enrolled = yield* enrollContactFromAutomation({
          workspaceId: ws,
          sequenceId: seqId,
          contactId: "contact-race",
          now,
        });
        assert.strictEqual(enrolled.enrolled, true);

        // Synchronize both concurrent ticks right after listDueEnrollments so both read the same due row
        const reads = yield* Ref.make(0);
        const bothRead = yield* Deferred.make<void>();
        const synchronizedStore = SequenceStore.of({
          ...seqStore,
          listDueEnrollments: (at, limit) =>
            Effect.gen(function* () {
              const rows = yield* seqStore.listDueEnrollments(at, limit);
              const count = yield* Ref.updateAndGet(reads, (n) => n + 1);
              if (count === 2) {
                yield* Deferred.succeed(bothRead, undefined);
              }
              yield* Deferred.await(bothRead);

              return rows;
            }),
        });

        const tickAt = DateTime.add(now, { seconds: 10 });
        const [tickA, tickB] = yield* Effect.all(
          [runDueSequenceSteps(tickAt), runDueSequenceSteps(tickAt)],
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(SequenceStore, synchronizedStore));

        assert.strictEqual(tickA.length + tickB.length, 1);
        assert.strictEqual(sentMessages.length, 1);

        const stored = yield* seqStore.getEnrollment(enrollmentIdOf(seqId, "contact-race"));
        assert.strictEqual(stored?.status, "completed");
        assert.strictEqual(stored?.currentStepIndex, 1);
      }).pipe(
        Effect.provide(
          makeTestLayer({
            sentMessages,
            lastInboundAt: "2026-12-05T11:30:00Z",
          }),
        ),
      );
    },
  );

  it.effect(
    "concurrent inbound reply while step 0 is sending does not get clobbered back to active",
    () => {
      const sentMessages: Array<AutomatedMessageRequest> = [];
      const seqId = SequenceId.make("seq-reply-race-1");
      const spec: SequenceSpec = {
        name: "Two-step reply-race sequence",
        stopOn: ["reply"],
        steps: [
          { after: "0m", channel: "dm", text: "Step 0" },
          { after: "1h", channel: "dm", text: "Step 1" },
        ],
      };

      return Effect.gen(function* () {
        const api = yield* MemberApi.Client;
        const seqStore = yield* SequenceStore;
        const actions = yield* Actions;

        yield* api.CreateSequence(
          { sequenceId: seqId, workspaceId: ws, spec, activate: true },
          { consistency: "strong" },
        );
        yield* seqStore.putSequence({
          sequenceId: seqId,
          workspaceId: ws,
          name: spec.name,
          description: null,
          status: "active",
          version: 1,
          spec,
          createdAt: now,
          updatedAt: now,
        });

        const enrId = enrollmentIdOf(seqId, "contact-reply-race");
        yield* enrollContactFromAutomation({
          workspaceId: ws,
          sequenceId: seqId,
          contactId: "contact-reply-race",
          now,
        });

        const sendEntered = yield* Deferred.make<void>();
        const releaseSend = yield* Deferred.make<void>();
        const gatedActions = Actions.of({
          ...actions,
          sendMessage: (req) =>
            Effect.gen(function* () {
              yield* Deferred.succeed(sendEntered, undefined);
              yield* Deferred.await(releaseSend);
              return yield* actions.sendMessage(req);
            }),
        });

        const tickAt = DateTime.add(now, { seconds: 10 });
        const tickFiber = yield* runDueSequenceSteps(tickAt).pipe(
          Effect.provideService(Actions, gatedActions),
          Effect.forkChild,
        );
        yield* Deferred.await(sendEntered);

        // Contact replies while step 0 send is in flight -> stops enrollment in aggregate and store
        yield* dispatchAutomationEvent({
          eventId: "evt-reply-mid-send",
          workspaceId: ws,
          type: "message.received",
          occurredAt: DateTime.add(tickAt, { seconds: 1 }),
          resourceId: "msg-in-race",
          facts: { contact: { id: "contact-reply-race" }, message: { id: "msg-in-race" } },
        });
        yield* Deferred.succeed(releaseSend, undefined);
        yield* Fiber.await(tickFiber);

        const stored = yield* seqStore.getEnrollment(enrId);
        assert.strictEqual(stored?.status, "stopped");
        assert.strictEqual(stored?.stopReason, "contact_replied");
        assert.strictEqual(stored?.nextDueAt, null);

        // Next tick after 2h must NOT send step 1
        const laterTick = yield* runDueSequenceSteps(DateTime.add(tickAt, { hours: 2 }));
        assert.strictEqual(laterTick.length, 0);
        assert.strictEqual(sentMessages.length, 1);
      }).pipe(
        Effect.provide(
          makeTestLayer({
            sentMessages,
            lastInboundAt: "2026-12-05T11:30:00Z",
          }),
        ),
      );
    },
  );
});
