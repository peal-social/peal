import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "../Automation/Automation.id.ts";
import { approveAutomations } from "../Permissions.ts";
import { RunId } from "../Run/Run.id.ts";
import {
  ApprovalApproved,
  ApprovalErased,
  ApprovalRejected,
  ApprovalRequested,
  ApprovalTimedOut,
  ApproveRequest,
  EraseApproval,
  ExpireApproval,
  RejectRequest,
  RequestApproval,
} from "./Approval.commands.ts";
import { ApprovalId } from "./Approval.id.ts";
import {
  ApprovalAlreadyDecided,
  ApprovalExpired,
  ApprovalNotFound,
} from "./Approval.rejections.ts";

export const ApprovalStatus = Schema.Literals(["pending", "approved", "rejected", "expired"]);
export type ApprovalStatus = typeof ApprovalStatus.Type;

export const ApprovalState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Present", {
    approvalId: ApprovalId,
    workspaceId: WorkspaceId,
    automationId: AutomationId,
    runId: RunId,
    stepIndex: Schema.Int,
    actionType: Schema.String,
    title: Schema.String,
    status: ApprovalStatus,
    decidedBy: Schema.NullOr(Schema.String),
    decisionReason: Schema.NullOr(Schema.String),
    expiresAt: Schema.DateTimeUtc,
    decidedAt: Schema.NullOr(Schema.DateTimeUtc),
    createdAt: Schema.DateTimeUtc,
  }),
]);
export type ApprovalState = typeof ApprovalState.Type;

export const foldApproval = {
  ApprovalRequested: (
    _s: ApprovalState,
    e: ApprovalRequested,
    at: DateTime.Utc,
  ): ApprovalState => ({
    _tag: "Present",
    approvalId: e.approvalId,
    workspaceId: e.workspaceId,
    automationId: e.automationId,
    runId: e.runId,
    stepIndex: e.stepIndex,
    actionType: e.actionType,
    title: e.title,
    status: "pending",
    decidedBy: null,
    decisionReason: null,
    expiresAt: e.expiresAt,
    decidedAt: null,
    createdAt: at,
  }),
  ApprovalApproved: (s: ApprovalState, e: ApprovalApproved, at: DateTime.Utc): ApprovalState =>
    s._tag === "Present"
      ? {
          ...s,
          status: "approved",
          decidedBy: e.decidedBy,
          decisionReason: e.note,
          decidedAt: at,
        }
      : s,
  ApprovalRejected: (s: ApprovalState, e: ApprovalRejected, at: DateTime.Utc): ApprovalState =>
    s._tag === "Present"
      ? {
          ...s,
          status: "rejected",
          decidedBy: e.decidedBy,
          decisionReason: e.reason,
          decidedAt: at,
        }
      : s,
  ApprovalTimedOut: (s: ApprovalState, at: DateTime.Utc): ApprovalState =>
    s._tag === "Present" && s.status === "pending" ? { ...s, status: "expired", decidedAt: at } : s,
  ApprovalErased: (): ApprovalState => ({ _tag: "Absent" }),
};

/** Human-in-the-loop approval aggregate guarding high-impact automation steps. */
export class Approval extends Domain.Aggregate(
  "Approval",
  {
    id: ApprovalId,
    state: ApprovalState,
    initial: { _tag: "Absent" },
    commands: [RequestApproval, ApproveRequest, RejectRequest, ExpireApproval, EraseApproval],
    keyOf: (cmd) => cmd.approvalId,
    decide: {
      RequestApproval: (s, cmd) => {
        if (s._tag === "Present") return [];
        return [
          ApprovalRequested.make({
            approvalId: cmd.approvalId,
            workspaceId: cmd.workspaceId,
            automationId: cmd.automationId,
            runId: cmd.runId,
            stepIndex: cmd.stepIndex,
            actionType: cmd.actionType,
            title: cmd.title,
            expiresAt: cmd.expiresAt,
          }),
        ];
      },
      ApproveRequest: Effect.fn(function* (s, cmd) {
        const actor = yield* memberWith(approveAutomations, cmd.workspaceId);
        if (
          s._tag !== "Present" ||
          s.workspaceId !== cmd.workspaceId ||
          s.automationId !== cmd.automationId
        ) {
          return yield* ApprovalNotFound.make({ approvalId: cmd.approvalId });
        }
        if (s.status !== "pending") {
          return yield* ApprovalAlreadyDecided.make({
            approvalId: cmd.approvalId,
            status: s.status,
          });
        }
        const now = yield* DateTime.now;
        if (DateTime.toEpochMillis(now) >= DateTime.toEpochMillis(s.expiresAt)) {
          return yield* ApprovalExpired.make({
            approvalId: cmd.approvalId,
            expiresAt: s.expiresAt,
          });
        }

        return [
          ApprovalApproved.make({
            workspaceId: cmd.workspaceId,
            decidedBy: actor.userId,
            note: cmd.note ?? null,
          }),
        ];
      }),
      RejectRequest: Effect.fn(function* (s, cmd) {
        const actor = yield* memberWith(approveAutomations, cmd.workspaceId);
        if (
          s._tag !== "Present" ||
          s.workspaceId !== cmd.workspaceId ||
          s.automationId !== cmd.automationId
        ) {
          return yield* ApprovalNotFound.make({ approvalId: cmd.approvalId });
        }
        if (s.status !== "pending") {
          return yield* ApprovalAlreadyDecided.make({
            approvalId: cmd.approvalId,
            status: s.status,
          });
        }

        return [
          ApprovalRejected.make({
            workspaceId: cmd.workspaceId,
            decidedBy: actor.userId,
            reason: cmd.reason ?? null,
          }),
        ];
      }),
      ExpireApproval: (s, cmd) =>
        s._tag === "Present" && s.status === "pending"
          ? [ApprovalTimedOut.make({ workspaceId: cmd.workspaceId })]
          : [],
      EraseApproval: (s) => (s._tag === "Absent" ? [] : [ApprovalErased.make()]),
    },
    evolve: {
      ApprovalRequested: (s, e, { at }) => foldApproval.ApprovalRequested(s, e, at),
      ApprovalApproved: (s, e, { at }) => foldApproval.ApprovalApproved(s, e, at),
      ApprovalRejected: (s, e, { at }) => foldApproval.ApprovalRejected(s, e, at),
      ApprovalTimedOut: (s, _e, { at }) => foldApproval.ApprovalTimedOut(s, at),
      ApprovalErased: () => foldApproval.ApprovalErased(),
    },
    reply: {
      RequestApproval: (s, events) => ({
        approvalId: s._tag === "Present" ? s.approvalId : ApprovalId.make("missing"),
        duplicate: events.length === 0,
      }),
      ApproveRequest: (s) => ({
        approvalId: s._tag === "Present" ? s.approvalId : ApprovalId.make("missing"),
        status: "approved" as const,
      }),
      RejectRequest: (s) => ({
        approvalId: s._tag === "Present" ? s.approvalId : ApprovalId.make("missing"),
        status: "rejected" as const,
      }),
      ExpireApproval: (s, events) => ({
        approvalId: s._tag === "Present" ? s.approvalId : ApprovalId.make("missing"),
        expired: events.length > 0 && s._tag === "Present" && s.status === "expired",
      }),
    },
  },
  {
    description:
      "Human-in-the-loop approval request aggregate for pausing, approving, rejecting, and expiring automation runs.",
  },
) {}
