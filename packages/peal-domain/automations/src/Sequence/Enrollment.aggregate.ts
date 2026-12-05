import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { manageAutomations } from "../Permissions.ts";
import {
  AdvanceEnrollment,
  ContactEnrolled,
  EnrollContact,
  EnrollContactInternal,
  EnrollmentErased,
  EnrollmentStepAdvanced,
  EnrollmentStopped,
  EraseEnrollment,
  StopEnrollment,
  UnenrollContact,
} from "./Enrollment.commands.ts";
import { EnrollmentNotFound } from "./EnrollmentNotFound.rejection.ts";
import { EnrollmentId, SequenceId } from "./Sequence.id.ts";

/** Internal state of the `Enrollment` aggregate (opaque contactId only, zero PII). */
export const EnrollmentState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Present", {
    enrollmentId: EnrollmentId,
    workspaceId: WorkspaceId,
    sequenceId: SequenceId,
    contactId: Schema.String,
    socialAccountId: Schema.NullOr(Schema.String),
    conversationId: Schema.NullOr(Schema.String),
    platform: Schema.NullOr(Schema.String),
    status: Schema.Literals(["active", "completed", "stopped"]),
    currentStepIndex: Schema.Int,
    totalSteps: Schema.Int,
    nextDueAt: Schema.NullOr(Schema.DateTimeUtc),
    stopReason: Schema.NullOr(Schema.String),
    lastActionId: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("Erased", {}),
]);
export type EnrollmentState = typeof EnrollmentState.Type;

/** Tracks one contact's progression through a timed drip sequence. */
export class Enrollment extends Domain.Aggregate(
  "Enrollment",
  {
    id: EnrollmentId,
    state: EnrollmentState,
    initial: { _tag: "Absent" },
    commands: [
      EnrollContact,
      EnrollContactInternal,
      UnenrollContact,
      AdvanceEnrollment,
      StopEnrollment,
      EraseEnrollment,
    ],
    keyOf: (cmd) => cmd.enrollmentId,
    decide: {
      EnrollContact: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag === "Present" && s.status === "active") return [];
        return [
          ContactEnrolled.make({
            workspaceId: cmd.workspaceId,
            sequenceId: cmd.sequenceId,
            contactId: cmd.contactId,
            socialAccountId: cmd.socialAccountId ?? null,
            conversationId: cmd.conversationId ?? null,
            platform: cmd.platform ?? null,
            nextDueAt: cmd.nextDueAt,
            totalSteps: cmd.totalSteps,
          }),
        ];
      }),
      EnrollContactInternal: (s, cmd) =>
        Effect.succeed(
          s._tag === "Present" && s.status === "active"
            ? []
            : [
                ContactEnrolled.make({
                  workspaceId: cmd.workspaceId,
                  sequenceId: cmd.sequenceId,
                  contactId: cmd.contactId,
                  socialAccountId: cmd.socialAccountId,
                  conversationId: cmd.conversationId,
                  platform: cmd.platform,
                  nextDueAt: cmd.nextDueAt,
                  totalSteps: cmd.totalSteps,
                }),
              ],
        ),
      UnenrollContact: Effect.fn(function* (s, cmd) {
        yield* memberWith(manageAutomations, cmd.workspaceId);
        if (s._tag !== "Present" || s.workspaceId !== cmd.workspaceId || s.status !== "active") {
          return yield* EnrollmentNotFound.make({
            sequenceId: cmd.sequenceId,
            contactId: cmd.contactId,
          });
        }
        return [EnrollmentStopped.make({ reason: "manual_unenroll" })];
      }),
      AdvanceEnrollment: (s, cmd) =>
        Effect.succeed(
          s._tag === "Present" &&
            s.workspaceId === cmd.workspaceId &&
            s.status === "active" &&
            s.currentStepIndex === cmd.completedStepIndex
            ? [
                EnrollmentStepAdvanced.make({
                  completedStepIndex: cmd.completedStepIndex,
                  nextStepIndex: cmd.nextStepIndex,
                  nextDueAt: cmd.nextDueAt,
                  completed: cmd.completed,
                  lastActionId: cmd.lastActionId,
                }),
              ]
            : [],
        ),
      StopEnrollment: (s, cmd) =>
        Effect.succeed(
          s._tag === "Present" && s.workspaceId === cmd.workspaceId && s.status === "active"
            ? [EnrollmentStopped.make({ reason: cmd.reason })]
            : [],
        ),
      EraseEnrollment: (s, cmd) =>
        Effect.succeed(
          s._tag === "Present" && s.workspaceId === cmd.workspaceId
            ? [EnrollmentErased.make()]
            : [],
        ),
    },
    reply: {
      EnrollContact: (s, events) => ({
        enrollmentId: s._tag === "Present" ? s.enrollmentId : EnrollmentId.make("unknown"),
        alreadyActive: events.length === 0,
      }),
      EnrollContactInternal: (s, events) => ({
        enrollmentId: s._tag === "Present" ? s.enrollmentId : EnrollmentId.make("unknown"),
        alreadyActive: events.length === 0,
      }),
      UnenrollContact: (s) => ({
        enrollmentId: s._tag === "Present" ? s.enrollmentId : EnrollmentId.make("unknown"),
      }),
    },
    evolve: {
      ContactEnrolled: (_s, e, { id }) => ({
        _tag: "Present" as const,
        enrollmentId: id,
        workspaceId: e.workspaceId,
        sequenceId: e.sequenceId,
        contactId: e.contactId,
        socialAccountId: e.socialAccountId,
        conversationId: e.conversationId,
        platform: e.platform,
        status: "active" as const,
        currentStepIndex: 0,
        totalSteps: e.totalSteps,
        nextDueAt: e.nextDueAt,
        stopReason: null,
        lastActionId: null,
      }),
      EnrollmentStepAdvanced: (s, e) =>
        s._tag === "Present"
          ? {
              ...s,
              currentStepIndex: e.nextStepIndex,
              nextDueAt: e.nextDueAt,
              status: e.completed ? ("completed" as const) : ("active" as const),
              lastActionId: e.lastActionId,
            }
          : s,
      EnrollmentStopped: (s, e) =>
        s._tag === "Present"
          ? { ...s, status: "stopped" as const, nextDueAt: null, stopReason: e.reason }
          : s,
      EnrollmentErased: () => ({ _tag: "Erased" as const }),
    },
  },
  {
    description: "Tracks one contact's timed enrollment and stop conditions in a drip sequence.",
  },
) {}
