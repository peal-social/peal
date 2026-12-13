import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { AutomationId } from "../Automation/Automation.id.ts";
import { AutomationIndex } from "../Automation/AutomationIndex.ts";
import { SequenceActivated } from "./ActivateSequence.command.ts";
import { SequenceCreated } from "./CreateSequence.command.ts";
import { SequenceDeleted, SequenceErased } from "./DeleteSequence.command.ts";
import { Enrollment } from "./Enrollment.aggregate.ts";
import {
  ContactEnrolled,
  EnrollmentErased,
  EnrollmentStepAdvanced,
  EnrollmentStopped,
} from "./Enrollment.commands.ts";
import { SequencePaused } from "./PauseSequence.command.ts";
import { Sequence } from "./Sequence.aggregate.ts";
import { enrollmentCycleOf, SequenceStore } from "./SequenceStore.ts";
import { SequenceUpdated } from "./UpdateSequence.command.ts";

/** Projection mirroring `Sequence` events into `SequenceStore` and unified `AutomationIndex`. */
export class SequenceLedger extends Domain.Projection(
  "SequenceLedger",
  {
    from: [Sequence],
    key: Sequence,
    on: [
      SequenceCreated,
      SequenceUpdated,
      SequenceActivated,
      SequencePaused,
      SequenceDeleted,
      SequenceErased,
    ],
  },
  {
    description:
      "Maintains the drip sequences read store and surfaces sequences in /api/v1/automations?kind=sequence.",
  },
) {}

export const SequenceLedgerLive = SequenceLedger.toLayer(
  Effect.gen(function* () {
    const store = yield* SequenceStore;
    const index = yield* AutomationIndex;

    return Effect.fn(function* (batch) {
      for (const { key, event, envelope } of batch) {
        const autoId = AutomationId.make(key.id);
        switch (event._tag) {
          case "SequenceCreated":
            yield* store.putSequence({
              sequenceId: key.id,
              workspaceId: event.workspaceId,
              name: event.spec.name,
              description: event.spec.description ?? null,
              status: event.status,
              version: event.version,
              spec: event.spec,
              createdAt: envelope.at,
              updatedAt: envelope.at,
            });
            yield* index.put({
              automationId: autoId,
              workspaceId: event.workspaceId,
              kind: "sequence",
              name: event.spec.name,
              description: event.spec.description ?? null,
              status: event.status,
              version: event.version,
              eventType: null,
              scheduleInterval: null,
              spec: null,
              createdAt: envelope.at,
              updatedAt: envelope.at,
            });
            break;
          case "SequenceUpdated": {
            const existing = yield* store.getSequence(key.id);
            if (existing !== null) {
              yield* store.putSequence({
                ...existing,
                name: event.spec.name,
                description: event.spec.description ?? null,
                version: event.version,
                spec: event.spec,
                updatedAt: envelope.at,
              });
              yield* index.put({
                automationId: autoId,
                workspaceId: existing.workspaceId,
                kind: "sequence",
                name: event.spec.name,
                description: event.spec.description ?? null,
                status: existing.status,
                version: event.version,
                eventType: null,
                scheduleInterval: null,
                spec: null,
                createdAt: existing.createdAt,
                updatedAt: envelope.at,
              });
            }
            break;
          }
          case "SequenceActivated": {
            const existing = yield* store.getSequence(key.id);
            if (existing !== null) {
              yield* store.putSequence({
                ...existing,
                status: "active",
                version: event.version,
                updatedAt: envelope.at,
              });
              yield* index.put({
                automationId: autoId,
                workspaceId: existing.workspaceId,
                kind: "sequence",
                name: existing.name,
                description: existing.description,
                status: "active",
                version: event.version,
                eventType: null,
                scheduleInterval: null,
                spec: null,
                createdAt: existing.createdAt,
                updatedAt: envelope.at,
              });
            }
            break;
          }
          case "SequencePaused": {
            const existing = yield* store.getSequence(key.id);
            if (existing !== null) {
              yield* store.putSequence({
                ...existing,
                status: "paused",
                version: event.version,
                updatedAt: envelope.at,
              });
              yield* index.put({
                automationId: autoId,
                workspaceId: existing.workspaceId,
                kind: "sequence",
                name: existing.name,
                description: existing.description,
                status: "paused",
                version: event.version,
                eventType: null,
                scheduleInterval: null,
                spec: null,
                createdAt: existing.createdAt,
                updatedAt: envelope.at,
              });
            }
            break;
          }
          case "SequenceDeleted":
          case "SequenceErased":
            yield* store.removeSequence(key.id);
            yield* index.remove(autoId);
            break;
        }
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);

/** Projection mirroring `Enrollment` lifecycle events into `SequenceStore`. */
export class EnrollmentLedger extends Domain.Projection(
  "EnrollmentLedger",
  {
    from: [Enrollment],
    key: Enrollment,
    on: [ContactEnrolled, EnrollmentStepAdvanced, EnrollmentStopped, EnrollmentErased],
  },
  {
    description: "Maintains queryable sequence enrollment rows and due-step timestamps.",
  },
) {}

export const EnrollmentLedgerLive = EnrollmentLedger.toLayer(
  Effect.gen(function* () {
    const store = yield* SequenceStore;

    return Effect.fn(function* (batch) {
      for (const { key, event, envelope } of batch) {
        switch (event._tag) {
          case "ContactEnrolled": {
            const eventCycle = event.cycle ?? 1;
            const existing = yield* store.getEnrollment(key.id);
            if (existing !== null && enrollmentCycleOf(existing) >= eventCycle) break;
            yield* store.putEnrollment({
              enrollmentId: key.id,
              workspaceId: event.workspaceId,
              sequenceId: event.sequenceId,
              contactId: event.contactId,
              socialAccountId: event.socialAccountId,
              conversationId: event.conversationId,
              platform: event.platform,
              status: "active",
              cycle: eventCycle,
              currentStepIndex: 0,
              totalSteps: event.totalSteps,
              nextDueAt: event.nextDueAt,
              stopReason: null,
              enrolledAt: envelope.at,
              updatedAt: envelope.at,
            });
            break;
          }
          case "EnrollmentStepAdvanced": {
            const existing = yield* store.getEnrollment(key.id);
            if (existing === null || existing.status !== "active") break;
            if (event.cycle !== undefined && enrollmentCycleOf(existing) !== event.cycle) break;
            if (
              existing.currentStepIndex > event.nextStepIndex ||
              (existing.currentStepIndex === event.nextStepIndex && !event.completed)
            ) {
              break;
            }
            yield* store.putEnrollment({
              ...existing,
              cycle: event.cycle ?? enrollmentCycleOf(existing),
              currentStepIndex: event.nextStepIndex,
              nextDueAt: event.nextDueAt,
              status: event.completed ? "completed" : "active",
              updatedAt: envelope.at,
            });
            break;
          }
          case "EnrollmentStopped": {
            const existing = yield* store.getEnrollment(key.id);
            if (existing === null || existing.status !== "active") break;
            if (event.cycle !== undefined && enrollmentCycleOf(existing) !== event.cycle) break;
            yield* store.putEnrollment({
              ...existing,
              cycle: event.cycle ?? enrollmentCycleOf(existing),
              status: "stopped",
              nextDueAt: null,
              stopReason: event.reason,
              updatedAt: envelope.at,
            });
            break;
          }
          case "EnrollmentErased":
            break;
        }
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);
