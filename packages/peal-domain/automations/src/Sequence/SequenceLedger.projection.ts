import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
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
        const removeSequence = () =>
          store.removeSequence(key.id).pipe(Effect.andThen(index.remove(autoId)));
        const setSequenceStatus = (status: "active" | "paused", version: number) =>
          store.getSequence(key.id).pipe(
            Effect.flatMap((existing) =>
              existing === null
                ? Effect.void
                : store
                    .putSequence({
                      ...existing,
                      status,
                      version,
                      updatedAt: envelope.at,
                    })
                    .pipe(
                      Effect.andThen(
                        index.put({
                          automationId: autoId,
                          workspaceId: existing.workspaceId,
                          kind: "sequence",
                          name: existing.name,
                          description: existing.description,
                          status,
                          version,
                          eventType: null,
                          scheduleInterval: null,
                          spec: null,
                          createdAt: existing.createdAt,
                          updatedAt: envelope.at,
                        }),
                      ),
                    ),
            ),
          );
        yield* Match.valueTags(event, {
          SequenceCreated: (created) =>
            store
              .putSequence({
                sequenceId: key.id,
                workspaceId: created.workspaceId,
                name: created.spec.name,
                description: created.spec.description ?? null,
                status: created.status,
                version: created.version,
                spec: created.spec,
                createdAt: envelope.at,
                updatedAt: envelope.at,
              })
              .pipe(
                Effect.andThen(
                  index.put({
                    automationId: autoId,
                    workspaceId: created.workspaceId,
                    kind: "sequence",
                    name: created.spec.name,
                    description: created.spec.description ?? null,
                    status: created.status,
                    version: created.version,
                    eventType: null,
                    scheduleInterval: null,
                    spec: null,
                    createdAt: envelope.at,
                    updatedAt: envelope.at,
                  }),
                ),
              ),
          SequenceUpdated: (updated) =>
            store.getSequence(key.id).pipe(
              Effect.flatMap((existing) =>
                existing === null
                  ? Effect.void
                  : store
                      .putSequence({
                        ...existing,
                        name: updated.spec.name,
                        description: updated.spec.description ?? null,
                        version: updated.version,
                        spec: updated.spec,
                        updatedAt: envelope.at,
                      })
                      .pipe(
                        Effect.andThen(
                          index.put({
                            automationId: autoId,
                            workspaceId: existing.workspaceId,
                            kind: "sequence",
                            name: updated.spec.name,
                            description: updated.spec.description ?? null,
                            status: existing.status,
                            version: updated.version,
                            eventType: null,
                            scheduleInterval: null,
                            spec: null,
                            createdAt: existing.createdAt,
                            updatedAt: envelope.at,
                          }),
                        ),
                      ),
              ),
            ),
          SequenceActivated: (activated) => setSequenceStatus("active", activated.version),
          SequencePaused: (paused) => setSequenceStatus("paused", paused.version),
          SequenceDeleted: removeSequence,
          SequenceErased: removeSequence,
        });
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
        yield* Match.valueTags(event, {
          ContactEnrolled: (enrolled) => {
            const eventCycle = enrolled.cycle ?? 1;
            return store.getEnrollment(key.id).pipe(
              Effect.flatMap((existing) =>
                existing !== null && enrollmentCycleOf(existing) >= eventCycle
                  ? Effect.void
                  : store.putEnrollment({
                      enrollmentId: key.id,
                      workspaceId: enrolled.workspaceId,
                      sequenceId: enrolled.sequenceId,
                      contactId: enrolled.contactId,
                      socialAccountId: enrolled.socialAccountId,
                      conversationId: enrolled.conversationId,
                      platform: enrolled.platform,
                      status: "active",
                      cycle: eventCycle,
                      currentStepIndex: 0,
                      totalSteps: enrolled.totalSteps,
                      nextDueAt: enrolled.nextDueAt,
                      stopReason: null,
                      enrolledAt: envelope.at,
                      updatedAt: envelope.at,
                    }),
              ),
            );
          },
          EnrollmentStepAdvanced: (advanced) =>
            store.getEnrollment(key.id).pipe(
              Effect.flatMap((existing) => {
                if (existing === null || existing.status !== "active") return Effect.void;
                if (
                  advanced.cycle !== undefined &&
                  enrollmentCycleOf(existing) !== advanced.cycle
                ) {
                  return Effect.void;
                }
                if (
                  existing.currentStepIndex > advanced.nextStepIndex ||
                  (existing.currentStepIndex === advanced.nextStepIndex && !advanced.completed)
                ) {
                  return Effect.void;
                }
                return store.putEnrollment({
                  ...existing,
                  cycle: advanced.cycle ?? enrollmentCycleOf(existing),
                  currentStepIndex: advanced.nextStepIndex,
                  nextDueAt: advanced.nextDueAt,
                  status: advanced.completed ? "completed" : "active",
                  updatedAt: envelope.at,
                });
              }),
            ),
          EnrollmentStopped: (stopped) =>
            store.getEnrollment(key.id).pipe(
              Effect.flatMap((existing) => {
                if (existing === null || existing.status !== "active") return Effect.void;
                if (stopped.cycle !== undefined && enrollmentCycleOf(existing) !== stopped.cycle) {
                  return Effect.void;
                }
                return store.putEnrollment({
                  ...existing,
                  cycle: stopped.cycle ?? enrollmentCycleOf(existing),
                  status: "stopped",
                  nextDueAt: null,
                  stopReason: stopped.reason,
                  updatedAt: envelope.at,
                });
              }),
            ),
          EnrollmentErased: () => Effect.void,
        });
      }
    });
  }),
  { batch: { size: 100, wait: "1 second" } },
);
