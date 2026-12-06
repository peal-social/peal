import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "../Automation/Automation.id.ts";
import { RunId } from "../Run/Run.id.ts";
import { ApprovalId } from "./Approval.id.ts";
import {
  ApprovalAlreadyDecided,
  ApprovalExpired,
  ApprovalNotFound,
} from "./Approval.rejections.ts";

/** Zero-PII domain event emitted when an automation run pauses at an `approval.request` step. */
export class ApprovalRequested extends Domain.Event("ApprovalRequested", {
  approvalId: ApprovalId,
  workspaceId: WorkspaceId,
  automationId: AutomationId,
  runId: RunId,
  stepIndex: Schema.Int,
  actionType: Schema.String,
  title: Schema.String,
  expiresAt: Schema.DateTimeUtc,
}) {}

/** Internal idempotent command opening a pending approval request for a run. */
export class RequestApproval extends Domain.Command(
  "RequestApproval",
  {
    input: {
      approvalId: ApprovalId,
      workspaceId: WorkspaceId,
      automationId: AutomationId,
      runId: RunId,
      stepIndex: Schema.Int,
      actionType: Schema.String,
      title: Schema.String,
      expiresAt: Schema.DateTimeUtc,
    },
    events: [ApprovalRequested],
    reply: {
      approvalId: ApprovalId,
      duplicate: Schema.Boolean,
    },
  },
  {
    description:
      "Idempotently opens a pending human-in-the-loop approval request for an automation run.",
  },
) {}

export class ApprovalApproved extends Domain.Event("ApprovalApproved", {
  workspaceId: WorkspaceId,
  decidedBy: Schema.String,
  note: Schema.NullOr(Schema.String),
}) {}

export class ApproveRequest extends Domain.Command(
  "ApproveRequest",
  {
    middleware: [Session, Audited],
    input: {
      approvalId: ApprovalId,
      workspaceId: WorkspaceId,
      automationId: AutomationId,
      note: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
    },
    events: [ApprovalApproved],
    rejects: [MissingPermission, ApprovalNotFound, ApprovalAlreadyDecided, ApprovalExpired],
    reply: {
      approvalId: ApprovalId,
      status: Schema.Literal("approved"),
    },
  },
  {
    description:
      "Approves a pending automation approval request so the paused run resumes remaining steps. Needs automations:approve.",
  },
) {}

export class ApprovalRejected extends Domain.Event("ApprovalRejected", {
  workspaceId: WorkspaceId,
  decidedBy: Schema.String,
  reason: Schema.NullOr(Schema.String),
}) {}

export class RejectRequest extends Domain.Command(
  "RejectRequest",
  {
    middleware: [Session, Audited],
    input: {
      approvalId: ApprovalId,
      workspaceId: WorkspaceId,
      automationId: AutomationId,
      reason: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
    },
    events: [ApprovalRejected],
    rejects: [MissingPermission, ApprovalNotFound, ApprovalAlreadyDecided],
    reply: {
      approvalId: ApprovalId,
      status: Schema.Literal("rejected"),
    },
  },
  {
    description:
      "Rejects a pending automation approval request and stops remaining steps of the run. Needs automations:approve.",
  },
) {}

export class ApprovalTimedOut extends Domain.Event("ApprovalTimedOut", {
  workspaceId: WorkspaceId,
}) {}

export class ExpireApproval extends Domain.Command(
  "ExpireApproval",
  {
    input: {
      approvalId: ApprovalId,
      workspaceId: WorkspaceId,
    },
    events: [ApprovalTimedOut],
    reply: {
      approvalId: ApprovalId,
      expired: Schema.Boolean,
    },
  },
  {
    description: "Marks a pending approval request as expired once its deadline passes.",
  },
) {}

export class ApprovalErased extends Domain.Event("ApprovalErased", {}) {}

export class EraseApproval extends Domain.Command(
  "EraseApproval",
  {
    input: { approvalId: ApprovalId, workspaceId: WorkspaceId },
    events: [ApprovalErased],
  },
  {
    description: "Erases an approval aggregate during workspace erasure.",
  },
) {}
