import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EnrollmentNotFound } from "./EnrollmentNotFound.rejection.ts";
import { EnrollmentId, SequenceId } from "./Sequence.id.ts";

/** Lifecycle status of a contact's enrollment in a sequence. */
export const EnrollmentStatus = Schema.Literals(["active", "completed", "stopped"]);
export type EnrollmentStatus = typeof EnrollmentStatus.Type;

/** Recorded when a contact is enrolled into a drip sequence (opaque ids only, zero PII). */
export class ContactEnrolled extends Domain.Event("ContactEnrolled", {
  workspaceId: WorkspaceId,
  sequenceId: SequenceId,
  contactId: Schema.String,
  socialAccountId: Schema.NullOr(Schema.String),
  conversationId: Schema.NullOr(Schema.String),
  platform: Schema.NullOr(Schema.String),
  nextDueAt: Schema.DateTimeUtc,
  totalSteps: Schema.Int,
  cycle: Schema.optionalKey(Schema.Int),
}) {}

/** Recorded when an enrollment advances to the next step or completes all steps. */
export class EnrollmentStepAdvanced extends Domain.Event("EnrollmentStepAdvanced", {
  completedStepIndex: Schema.Int,
  nextStepIndex: Schema.Int,
  nextDueAt: Schema.NullOr(Schema.DateTimeUtc),
  completed: Schema.Boolean,
  lastActionId: Schema.NullOr(Schema.String),
  cycle: Schema.optionalKey(Schema.Int),
}) {}

/** Recorded when an active enrollment is stopped (manual unenroll, inbound reply, pause, or failure). */
export class EnrollmentStopped extends Domain.Event("EnrollmentStopped", {
  reason: Schema.String,
  cycle: Schema.optionalKey(Schema.Int),
}) {}

/** Recorded when an enrollment is erased during workspace erasure. */
export class EnrollmentErased extends Domain.Event("EnrollmentErased", {}) {}

/** Enroll a contact into an active drip sequence (member-facing API). */
export class EnrollContact extends Domain.Command(
  "EnrollContact",
  {
    middleware: [Session, Audited],
    input: {
      enrollmentId: EnrollmentId,
      workspaceId: WorkspaceId,
      sequenceId: SequenceId,
      contactId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
      socialAccountId: Schema.String.check(Schema.isMaxLength(160)).pipe(
        Schema.NullOr,
        Schema.optionalKey,
      ),
      conversationId: Schema.String.check(Schema.isMaxLength(160)).pipe(
        Schema.NullOr,
        Schema.optionalKey,
      ),
      platform: Schema.String.check(Schema.isMaxLength(64)).pipe(Schema.NullOr, Schema.optionalKey),
      nextDueAt: Schema.DateTimeUtc,
      totalSteps: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
    },
    events: [ContactEnrolled],
    rejects: [MissingPermission],
    reply: {
      enrollmentId: EnrollmentId,
      alreadyActive: Schema.Boolean,
      cycle: Schema.Int,
    },
  },
  {
    description:
      "Enrolls a contact into an active drip sequence (idempotent if already actively enrolled). Needs automations:manage.",
  },
) {}

/** Internal enrollment command invoked by workflow or event `enroll_sequence` steps. */
export class EnrollContactInternal extends Domain.Command(
  "EnrollContactInternal",
  {
    input: {
      enrollmentId: EnrollmentId,
      workspaceId: WorkspaceId,
      sequenceId: SequenceId,
      contactId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
      socialAccountId: Schema.NullOr(Schema.String),
      conversationId: Schema.NullOr(Schema.String),
      platform: Schema.NullOr(Schema.String),
      nextDueAt: Schema.DateTimeUtc,
      totalSteps: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
    },
    events: [ContactEnrolled],
    reply: {
      enrollmentId: EnrollmentId,
      alreadyActive: Schema.Boolean,
      cycle: Schema.Int,
    },
  },
  {
    description: "Internal command enrolling a contact from a workflow or automation step.",
  },
) {}

/** Unenroll a contact from a drip sequence (member-facing API). */
export class UnenrollContact extends Domain.Command(
  "UnenrollContact",
  {
    middleware: [Session, Audited],
    input: {
      enrollmentId: EnrollmentId,
      workspaceId: WorkspaceId,
      sequenceId: SequenceId,
      contactId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
    },
    events: [EnrollmentStopped],
    rejects: [MissingPermission, EnrollmentNotFound],
    reply: {
      enrollmentId: EnrollmentId,
    },
  },
  {
    description: "Stops an active contact enrollment in a drip sequence. Needs automations:manage.",
  },
) {}

/** Internal command advancing an enrollment after a timed step executes. */
export class AdvanceEnrollment extends Domain.Command(
  "AdvanceEnrollment",
  {
    input: {
      enrollmentId: EnrollmentId,
      workspaceId: WorkspaceId,
      completedStepIndex: Schema.Int,
      nextStepIndex: Schema.Int,
      nextDueAt: Schema.NullOr(Schema.DateTimeUtc),
      completed: Schema.Boolean,
      lastActionId: Schema.NullOr(Schema.String),
      cycle: Schema.optionalKey(Schema.Int),
    },
    events: [EnrollmentStepAdvanced],
    reply: {
      enrollmentId: EnrollmentId,
      advanced: Schema.Boolean,
      cycle: Schema.Int,
    },
  },
  {
    description: "Advances an active sequence enrollment after a step executes.",
  },
) {}

/** Internal command stopping an enrollment (e.g., on `stopOn: ["reply"]` or sequence deletion). */
export class StopEnrollment extends Domain.Command(
  "StopEnrollment",
  {
    input: {
      enrollmentId: EnrollmentId,
      workspaceId: WorkspaceId,
      reason: Schema.String,
      cycle: Schema.optionalKey(Schema.Int),
    },
    events: [EnrollmentStopped],
    reply: {
      enrollmentId: EnrollmentId,
      stopped: Schema.Boolean,
      cycle: Schema.Int,
    },
  },
  {
    description: "Stops an active sequence enrollment due to reply, unsubscribe, or policy.",
  },
) {}

/** Internal command erasing an enrollment during workspace erasure. */
export class EraseEnrollment extends Domain.Command(
  "EraseEnrollment",
  {
    input: {
      enrollmentId: EnrollmentId,
      workspaceId: WorkspaceId,
    },
    events: [EnrollmentErased],
  },
  {
    description: "Erases a sequence enrollment during workspace erasure.",
  },
) {}
