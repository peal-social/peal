import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "./Automation/Automation.id.ts";
import { initialControls } from "./Controls/Controls.aggregate.ts";
import { renderTemplate } from "./Evaluator.ts";
import { InternalApi } from "./InternalApi.api.ts";
import { Actions } from "./Ports/Actions.ts";
import { Contacts } from "./Ports/Contacts.ts";
import { Metering } from "./Ports/Metering.ts";
import { parseDurationMs } from "./RuleSpec.ts";
import { RunId } from "./Run/Run.id.ts";
import { RunStore } from "./Run/RunStore.ts";
import { enrollmentIdOf, type SequenceId } from "./Sequence/Sequence.id.ts";
import { enrollmentCycleOf, SequenceStore } from "./Sequence/SequenceStore.ts";

const window24hMs = 24 * 60 * 60_000;
const stepClaimLeaseMs = 60_000;

/** Compute when a step becomes due relative to `base`. */
export const computeNextDueAt = (base: DateTime.Utc, after: string): DateTime.Utc => {
  const ms = parseDurationMs(after) ?? 0;
  return DateTime.add(base, { milliseconds: ms });
};

/** Outcome of running one due drip sequence step. */
export interface SequenceStepResult {
  readonly enrollmentId: string;
  readonly sequenceId: SequenceId;
  readonly stepIndex: number;
  readonly status:
    | "sent"
    | "completed"
    | "skipped_paused"
    | "skipped_window"
    | "paused_allowance"
    | "failed";
  readonly reason: string | null;
}

/**
 * Enrolls a contact into an active sequence from an automation or workflow `enroll_sequence` step.
 * Safe and idempotent: if the sequence is missing/inactive or contact is already active, returns gracefully.
 */
export const enrollContactFromAutomation = (args: {
  readonly workspaceId: WorkspaceId;
  readonly sequenceId: SequenceId;
  readonly contactId: string;
  readonly socialAccountId?: string | null;
  readonly conversationId?: string | null;
  readonly platform?: string | null;
  readonly now: DateTime.Utc;
}) =>
  Effect.gen(function* () {
    const store = yield* SequenceStore;
    const internal = yield* InternalApi.Client;
    const contacts = yield* Contacts;

    const seq = yield* store.getSequence(args.sequenceId);
    if (seq === null || seq.workspaceId !== args.workspaceId || seq.status !== "active") {
      return { enrolled: false as const, reason: "sequence_not_active" as const };
    }
    const firstStep = seq.spec.steps[0];
    if (firstStep === undefined) {
      return { enrolled: false as const, reason: "sequence_empty" as const };
    }
    const contact = yield* contacts.getContact(args.workspaceId, args.contactId);
    const enrollmentId = enrollmentIdOf(args.sequenceId, args.contactId);
    const nextDueAt = computeNextDueAt(args.now, firstStep.after);
    const socialAccountId =
      args.socialAccountId ?? contact?.socialAccountId ?? seq.spec.socialAccountId ?? null;
    const conversationId = args.conversationId ?? contact?.conversationId ?? null;
    const platform = args.platform ?? contact?.platform ?? seq.spec.platform ?? null;

    const existing = yield* store.getEnrollment(enrollmentId);
    let nextCycle: number;
    if (existing === null) {
      nextCycle = 1;
    } else if (existing.status === "active") {
      nextCycle = enrollmentCycleOf(existing);
    } else {
      nextCycle = enrollmentCycleOf(existing) + 1;
    }

    const result = yield* internal
      .EnrollContactInternal(
        {
          enrollmentId,
          workspaceId: args.workspaceId,
          sequenceId: args.sequenceId,
          contactId: args.contactId,
          socialAccountId,
          conversationId,
          platform,
          nextDueAt,
          totalSteps: seq.spec.steps.length,
        },
        {
          commandId: `enroll-auto:${enrollmentId}:c${nextCycle}:${DateTime.toEpochMillis(args.now)}`,
          consistency: "strong",
        },
      )
      .pipe(Effect.orDie);

    if (!result.reply.alreadyActive) {
      yield* store.putEnrollment({
        enrollmentId,
        workspaceId: args.workspaceId,
        sequenceId: args.sequenceId,
        contactId: args.contactId,
        socialAccountId,
        conversationId,
        platform,
        status: "active",
        cycle: result.reply.cycle,
        currentStepIndex: 0,
        totalSteps: seq.spec.steps.length,
        nextDueAt,
        stopReason: null,
        enrolledAt: args.now,
        updatedAt: args.now,
      });
    }

    return {
      enrolled: true as const,
      enrollmentId,
      alreadyActive: result.reply.alreadyActive,
    };
  });

/**
 * Stops all active enrollments for `(workspaceId, contactId)` whose sequence specifies
 * `stopOn` containing `"reply"` (default behavior when `stopOn` is omitted).
 */
export const handleInboundReplyForSequences = (args: {
  readonly workspaceId: WorkspaceId;
  readonly contactId: string;
  readonly now: DateTime.Utc;
}) =>
  Effect.gen(function* () {
    const store = yield* SequenceStore;
    const internal = yield* InternalApi.Client;
    const active = yield* store.listActiveEnrollmentsForContact(args.workspaceId, args.contactId);
    const stopped: Array<string> = [];

    for (const enrollment of active) {
      const seq = yield* store.getSequence(enrollment.sequenceId);
      const stopOn = seq?.spec.stopOn ?? ["reply"];
      if (!stopOn.includes("reply")) continue;

      const cycle = enrollmentCycleOf(enrollment);
      const stopResult = yield* internal
        .StopEnrollment(
          {
            enrollmentId: enrollment.enrollmentId,
            workspaceId: args.workspaceId,
            reason: "contact_replied",
            cycle,
          },
          {
            commandId: `stop-reply:${enrollment.enrollmentId}:c${cycle}:${DateTime.toEpochMillis(args.now)}`,
          },
        )
        .pipe(Effect.orDie);

      if (!stopResult.reply.stopped) continue;

      yield* store.putEnrollment({
        ...enrollment,
        cycle,
        status: "stopped",
        nextDueAt: null,
        stopReason: "contact_replied",
        updatedAt: args.now,
      });
      stopped.push(enrollment.enrollmentId);
    }

    return stopped;
  });

/**
 * Polls due drip sequence enrollments and sends their current timed step.
 * Enforces:
 * - Workspace global + billing allowance kill switches
 * - `HUMAN_AGENT` strict rejection
 * - 24h messaging window (WhatsApp approved templates allowed outside 24h; non-template DMs skipped cleanly)
 * - Idempotent `automationRuns` billing metering per `(enrollmentId, stepIndex)`
 * - Loop prevention via `RunStore.markAutomatedOutput`
 */
export const runDueSequenceSteps = (now: DateTime.Utc, limit = 100) =>
  Effect.gen(function* () {
    const seqStore = yield* SequenceStore;
    const runStore = yield* RunStore;
    const actions = yield* Actions;
    const contacts = yield* Contacts;
    const metering = yield* Metering;
    const internal = yield* InternalApi.Client;

    const due = yield* seqStore.listDueEnrollments(now, limit);
    const results: Array<SequenceStepResult> = [];

    for (const enrollment of due) {
      const seq = yield* seqStore.getSequence(enrollment.sequenceId);
      if (seq === null || seq.status !== "active") {
        results.push({
          enrollmentId: enrollment.enrollmentId,
          sequenceId: enrollment.sequenceId,
          stepIndex: enrollment.currentStepIndex,
          status: "skipped_paused",
          reason: seq === null ? "sequence_deleted" : "sequence_not_active",
        });
        continue;
      }

      const controls =
        (yield* internal.InternalControls.get(enrollment.workspaceId, { atLeast: [] }).pipe(
          Effect.orDie,
        )) ?? initialControls;
      if (controls.paused || controls.allowancePaused) {
        results.push({
          enrollmentId: enrollment.enrollmentId,
          sequenceId: enrollment.sequenceId,
          stepIndex: enrollment.currentStepIndex,
          status: "skipped_paused",
          reason: controls.paused ? "workspace_paused" : "allowance_paused",
        });
        continue;
      }

      if (enrollment.nextDueAt === null) continue;
      const cycle = enrollmentCycleOf(enrollment);
      const claimed = yield* seqStore.claimDueEnrollment({
        enrollmentId: enrollment.enrollmentId,
        expectedCycle: cycle,
        expectedStepIndex: enrollment.currentStepIndex,
        expectedNextDueAt: enrollment.nextDueAt,
        leaseUntil: DateTime.add(now, { milliseconds: stepClaimLeaseMs }),
        now,
      });
      if (claimed === null) continue;

      const step = seq.spec.steps[claimed.currentStepIndex];
      if (step === undefined) {
        const advResult = yield* internal
          .AdvanceEnrollment(
            {
              enrollmentId: claimed.enrollmentId,
              workspaceId: claimed.workspaceId,
              completedStepIndex: claimed.currentStepIndex,
              nextStepIndex: claimed.currentStepIndex,
              nextDueAt: null,
              completed: true,
              lastActionId: null,
              cycle,
            },
            {
              commandId: `complete:${claimed.enrollmentId}:c${cycle}:${claimed.currentStepIndex}`,
            },
          )
          .pipe(Effect.orDie);
        if (advResult.reply.advanced) {
          yield* seqStore.putEnrollment({
            ...claimed,
            cycle,
            status: "completed",
            nextDueAt: null,
            updatedAt: now,
          });
        }
        results.push({
          enrollmentId: claimed.enrollmentId,
          sequenceId: claimed.sequenceId,
          stepIndex: claimed.currentStepIndex,
          status: "completed",
          reason: null,
        });
        continue;
      }

      // Guard 1: HUMAN_AGENT is never permitted for automated sends
      if (step.tag !== undefined && step.tag.toUpperCase() === "HUMAN_AGENT") {
        const stopResult = yield* internal
          .StopEnrollment(
            {
              enrollmentId: claimed.enrollmentId,
              workspaceId: claimed.workspaceId,
              reason: "human_agent_forbidden",
              cycle,
            },
            {
              commandId: `stop-human-agent:${claimed.enrollmentId}:c${cycle}:${claimed.currentStepIndex}`,
            },
          )
          .pipe(Effect.orDie);
        if (stopResult.reply.stopped) {
          yield* seqStore.putEnrollment({
            ...claimed,
            cycle,
            status: "stopped",
            nextDueAt: null,
            stopReason: "human_agent_forbidden",
            updatedAt: now,
          });
        }
        results.push({
          enrollmentId: claimed.enrollmentId,
          sequenceId: claimed.sequenceId,
          stepIndex: claimed.currentStepIndex,
          status: "failed",
          reason: "human_agent_forbidden",
        });
        continue;
      }

      const channel = step.channel ?? (step.template !== undefined ? "whatsapp_template" : "dm");
      const contact = yield* contacts.getContact(claimed.workspaceId, claimed.contactId);

      // Guard 2: Platform 24h window enforcement (approved WhatsApp templates allowed outside 24h)
      if (channel !== "whatsapp_template" && contact?.lastInboundAt != null) {
        const lastInboundMs = DateTime.toEpochMillis(DateTime.makeUnsafe(contact.lastInboundAt));
        const nowMs = DateTime.toEpochMillis(now);
        if (nowMs - lastInboundMs > window24hMs) {
          const stopResult = yield* internal
            .StopEnrollment(
              {
                enrollmentId: claimed.enrollmentId,
                workspaceId: claimed.workspaceId,
                reason: "outside_24h_window",
                cycle,
              },
              {
                commandId: `stop-window:${claimed.enrollmentId}:c${cycle}:${claimed.currentStepIndex}`,
              },
            )
            .pipe(Effect.orDie);
          if (stopResult.reply.stopped) {
            yield* seqStore.putEnrollment({
              ...claimed,
              cycle,
              status: "stopped",
              nextDueAt: null,
              stopReason: "outside_24h_window",
              updatedAt: now,
            });
          }
          results.push({
            enrollmentId: claimed.enrollmentId,
            sequenceId: claimed.sequenceId,
            stepIndex: claimed.currentStepIndex,
            status: "skipped_window",
            reason: "outside_24h_window",
          });
          continue;
        }
      }

      // Guard 3: Idempotent per-cycle, per-step metering via automationRuns
      const runId = RunId.make(
        `seq:${claimed.enrollmentId}:c${cycle}:step:${claimed.currentStepIndex}`,
      );
      const claim = yield* metering.claimRun({
        workspaceId: claimed.workspaceId,
        runId,
        at: now,
      });
      if (claim._tag === "Paused") {
        yield* internal
          .SetAllowancePause(
            { workspaceId: claimed.workspaceId, paused: true, reason: claim.reason },
            {
              commandId: `pause-allowance:${claimed.workspaceId}:${runId}`,
              consistency: "strong",
            },
          )
          .pipe(Effect.orDie);
        results.push({
          enrollmentId: claimed.enrollmentId,
          sequenceId: claimed.sequenceId,
          stepIndex: claimed.currentStepIndex,
          status: "paused_allowance",
          reason: claim.reason,
        });
        continue;
      }

      const facts = {
        contact: {
          id: claimed.contactId,
          tags: contact?.tags ?? [],
          fields: contact?.fields ?? {},
        },
        sequence: {
          id: claimed.sequenceId,
          stepIndex: claimed.currentStepIndex,
        },
      };
      const renderedText = step.text !== undefined ? renderTemplate(step.text, facts) : undefined;
      const socialAccountId =
        claimed.socialAccountId ??
        contact?.socialAccountId ??
        seq.spec.socialAccountId ??
        "default";
      const conversationId = claimed.conversationId ?? contact?.conversationId ?? claimed.contactId;

      const sendResult = yield* actions
        .sendMessage({
          workspaceId: claimed.workspaceId,
          automationId: AutomationId.make(claimed.sequenceId),
          runId,
          socialAccountId,
          conversationId,
          text: renderedText ?? "",
          automated: true,
          humanAgent: false,
          ...(step.mediaUrls === undefined
            ? {}
            : { attachments: step.mediaUrls.map((url) => ({ type: "media", url })) }),
          ...(step.template === undefined ? {} : { template: step.template }),
        })
        .pipe(
          Effect.map((ok) => ({ ok: true as const, messageId: ok.messageId })),
          Effect.catchTag("ActionFailed", (err) =>
            Effect.succeed({ ok: false as const, code: err.code }),
          ),
        );

      const actionId = `${runId}:send`;
      yield* runStore.recordAction({
        actionId,
        workspaceId: claimed.workspaceId,
        automationId: AutomationId.make(claimed.sequenceId),
        runId,
        stepType:
          channel === "whatsapp_template" ? "sequence.whatsapp_template" : "sequence.send_message",
        subjectId: claimed.contactId,
        status: sendResult.ok ? "succeeded" : "failed",
        errorCode: sendResult.ok ? null : sendResult.code,
        executedAt: now,
      });

      if (!sendResult.ok) {
        const stopResult = yield* internal
          .StopEnrollment(
            {
              enrollmentId: claimed.enrollmentId,
              workspaceId: claimed.workspaceId,
              reason: `send_failed:${sendResult.code}`,
              cycle,
            },
            {
              commandId: `stop-fail:${claimed.enrollmentId}:c${cycle}:${claimed.currentStepIndex}`,
            },
          )
          .pipe(Effect.orDie);
        if (stopResult.reply.stopped) {
          yield* seqStore.putEnrollment({
            ...claimed,
            cycle,
            status: "stopped",
            nextDueAt: null,
            stopReason: `send_failed:${sendResult.code}`,
            updatedAt: now,
          });
        }
        results.push({
          enrollmentId: claimed.enrollmentId,
          sequenceId: claimed.sequenceId,
          stepIndex: claimed.currentStepIndex,
          status: "failed",
          reason: sendResult.code,
        });
        continue;
      }

      // Mark sent message id in automated_outputs so outbound echoes never re-trigger automations
      yield* runStore.markAutomatedOutput({
        workspaceId: claimed.workspaceId,
        outputId: sendResult.messageId,
        at: now,
      });

      const nextIndex = claimed.currentStepIndex + 1;
      const nextStep = seq.spec.steps[nextIndex];
      const completed = nextStep === undefined;
      const nextDueAt = completed ? null : computeNextDueAt(now, nextStep.after);

      const advResult = yield* internal
        .AdvanceEnrollment(
          {
            enrollmentId: claimed.enrollmentId,
            workspaceId: claimed.workspaceId,
            completedStepIndex: claimed.currentStepIndex,
            nextStepIndex: nextIndex,
            nextDueAt,
            completed,
            lastActionId: actionId,
            cycle,
          },
          { commandId: `adv:${claimed.enrollmentId}:c${cycle}:${claimed.currentStepIndex}` },
        )
        .pipe(Effect.orDie);

      if (advResult.reply.advanced) {
        yield* seqStore.putEnrollment({
          ...claimed,
          cycle,
          currentStepIndex: nextIndex,
          nextDueAt,
          status: completed ? "completed" : "active",
          updatedAt: now,
        });
      }

      results.push({
        enrollmentId: claimed.enrollmentId,
        sequenceId: claimed.sequenceId,
        stepIndex: claimed.currentStepIndex,
        status: completed ? "completed" : "sent",
        reason: null,
      });
    }

    return results;
  });
