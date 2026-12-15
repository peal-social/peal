import * as Domain from "@alchemy.run/domain";
import {
  AdAccountStatus,
  AdChangeKind,
  AdChangeStatus,
  AdNetwork,
  AdProposalActorKind,
  AdSpendCeiling,
  exceedsSpendCeiling,
} from "@peal/shared/Ads";
import {
  AdAccountId,
  AdCampaignId,
  AdChangeProposalId,
  PostId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { requireHumanOwner, requireWorkspaceAccess } from "../shared/Authorization.ts";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { AdCents } from "./AdAccount.aggregate.ts";

export class ProposalAlreadyExists extends Domain.Rejection("ProposalAlreadyExists") {}
export class ProposalNotFound extends Domain.Rejection("ProposalNotFound") {}
export class ProposalNotPending extends Domain.Rejection("ProposalNotPending") {}
export class ProposalNotVerified extends Domain.Rejection("ProposalNotVerified") {}
export class AdAccountNotApprovedForWrites extends Domain.Rejection(
  "AdAccountNotApprovedForWrites",
) {}
export class AdSpendCeilingExceeded extends Domain.Rejection("AdSpendCeilingExceeded", {
  dailyBudgetCapCents: AdCents,
  monthlySpendCeilingCents: AdCents,
  proposedDailyBudgetCents: AdCents,
}) {}

export class AdChangeProposed extends Domain.Event("AdChangeProposed", {
  adAccountId: AdAccountId,
  campaignId: Schema.NullOr(AdCampaignId),
  currentValue: Schema.String,
  estimatedDailySpendDeltaCents: Schema.Int,
  field: Schema.NonEmptyString,
  kind: AdChangeKind,
  linkedPostId: Schema.NullOr(PostId),
  network: AdNetwork,
  proposalId: AdChangeProposalId,
  proposedByKind: AdProposalActorKind,
  proposedDailyBudgetCents: AdCents,
  proposedValue: Schema.String,
  rationale: Schema.NonEmptyString,
  targetRef: Schema.NonEmptyString,
  workspaceId: WorkspaceId,
}) {}

export class AdChangeApproved extends Domain.Event("AdChangeApproved", {
  adAccountId: AdAccountId,
  approvedBy: UserId,
  approvedWithinCeiling: Schema.Literal(true),
  ceilingDailyBudgetCapCents: AdCents,
  ceilingMonthlySpendCents: AdCents,
  field: Schema.NonEmptyString,
  kind: AdChangeKind,
  network: AdNetwork,
  proposalId: AdChangeProposalId,
  proposedValue: Schema.String,
  targetRef: Schema.NonEmptyString,
  workspaceId: WorkspaceId,
}) {}

export class AdChangeRejected extends Domain.Event("AdChangeRejected", {
  proposalId: AdChangeProposalId,
  reason: Schema.String,
  rejectedBy: UserId,
  workspaceId: WorkspaceId,
}) {}

export class AdChangeVerified extends Domain.Event("AdChangeVerified", {
  liveVerifiedValue: Schema.String,
  previousValueSnapshot: Schema.String,
  proposalId: AdChangeProposalId,
  workspaceId: WorkspaceId,
}) {}

export class AdChangeExecutionFailed extends Domain.Event("AdChangeExecutionFailed", {
  errorMessage: Schema.NonEmptyString,
  proposalId: AdChangeProposalId,
  workspaceId: WorkspaceId,
}) {}

export class AdChangeRollbackRequested extends Domain.Event("AdChangeRollbackRequested", {
  adAccountId: AdAccountId,
  field: Schema.NonEmptyString,
  network: AdNetwork,
  previousValueSnapshot: Schema.String,
  proposalId: AdChangeProposalId,
  requestedBy: UserId,
  targetRef: Schema.NonEmptyString,
  workspaceId: WorkspaceId,
}) {}

export class ProposeAdChange extends Domain.Command("ProposeAdChange", {
  events: [AdChangeProposed],
  input: {
    adAccountId: AdAccountId,
    campaignId: Schema.NullOr(AdCampaignId),
    currentValue: Schema.String,
    estimatedDailySpendDeltaCents: Schema.Int,
    field: Schema.NonEmptyString,
    kind: AdChangeKind,
    linkedPostId: Schema.NullOr(PostId),
    network: AdNetwork,
    proposalId: AdChangeProposalId,
    proposedDailyBudgetCents: AdCents,
    proposedValue: Schema.String,
    rationale: Schema.NonEmptyString,
    targetRef: Schema.NonEmptyString,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ProposalAlreadyExists],
  reply: { proposalId: AdChangeProposalId },
}) {}

export class ApproveAdChange extends Domain.Command("ApproveAdChange", {
  events: [AdChangeApproved],
  input: {
    accountStatus: AdAccountStatus,
    ceiling: AdSpendCeiling,
    currentMonthSpendCents: AdCents,
    proposalId: AdChangeProposalId,
    remainingDaysInMonth: Schema.Int.check(Schema.isBetween({ maximum: 31, minimum: 0 })),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [
    Forbidden,
    HumanSessionRequired,
    ProposalNotFound,
    ProposalNotPending,
    AdAccountNotApprovedForWrites,
    AdSpendCeilingExceeded,
  ],
}) {}

export class RejectAdChange extends Domain.Command("RejectAdChange", {
  events: [AdChangeRejected],
  input: {
    proposalId: AdChangeProposalId,
    reason: Schema.String,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, ProposalNotFound, ProposalNotPending],
}) {}

export class MarkAdChangeVerified extends Domain.Command("MarkAdChangeVerified", {
  events: [AdChangeVerified],
  input: {
    liveVerifiedValue: Schema.String,
    previousValueSnapshot: Schema.String,
    proposalId: AdChangeProposalId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ProposalNotFound],
}) {}

export class MarkAdChangeFailed extends Domain.Command("MarkAdChangeFailed", {
  events: [AdChangeExecutionFailed],
  input: {
    errorMessage: Schema.NonEmptyString,
    proposalId: AdChangeProposalId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ProposalNotFound],
}) {}

export class RollbackAdChange extends Domain.Command("RollbackAdChange", {
  events: [AdChangeRollbackRequested],
  input: {
    proposalId: AdChangeProposalId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, ProposalNotFound, ProposalNotVerified],
}) {}

export const AdChangeProposalState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Existing", {
    adAccountId: AdAccountId,
    approvedBy: Schema.NullOr(UserId),
    approvedDailyCapCents: AdCents,
    campaignId: Schema.NullOr(AdCampaignId),
    currentValue: Schema.String,
    estimatedDailySpendDeltaCents: Schema.Int,
    field: Schema.NonEmptyString,
    kind: AdChangeKind,
    linkedPostId: Schema.NullOr(PostId),
    liveVerifiedValue: Schema.NullOr(Schema.String),
    network: AdNetwork,
    previousValueSnapshot: Schema.NullOr(Schema.String),
    proposalId: AdChangeProposalId,
    proposedByKind: AdProposalActorKind,
    proposedDailyBudgetCents: AdCents,
    proposedValue: Schema.String,
    rationale: Schema.NonEmptyString,
    status: AdChangeStatus,
    targetRef: Schema.NonEmptyString,
    workspaceId: WorkspaceId,
  }),
]);
export type AdChangeProposalState = typeof AdChangeProposalState.Type;

export class AdChangeProposal extends Domain.Aggregate("AdChangeProposal", {
  commands: [
    ProposeAdChange,
    ApproveAdChange,
    RejectAdChange,
    MarkAdChangeVerified,
    MarkAdChangeFailed,
    RollbackAdChange,
  ],
  decide: {
    ApproveAdChange: Effect.fn(function* (state, cmd) {
      // STRICT HUMAN-ONLY OWNER GATE: API keys & MCP agents can NEVER approve ad spend!
      const actor = yield* requireHumanOwner(cmd.workspaceId, "approve an ad change proposal");

      if (state._tag !== "Existing" || state.workspaceId !== cmd.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "pendingApproval") {
        return yield* new ProposalNotPending();
      }

      if (cmd.accountStatus !== "writesApproved") {
        return yield* new AdAccountNotApprovedForWrites();
      }

      if (
        exceedsSpendCeiling(
          cmd.ceiling,
          state.proposedDailyBudgetCents,
          cmd.currentMonthSpendCents,
          cmd.remainingDaysInMonth,
        )
      ) {
        return yield* new AdSpendCeilingExceeded({
          dailyBudgetCapCents: cmd.ceiling.dailyBudgetCapCents,
          monthlySpendCeilingCents: cmd.ceiling.monthlySpendCeilingCents,
          proposedDailyBudgetCents: state.proposedDailyBudgetCents,
        });
      }

      const approvedBy = actor._tag === "Member" ? actor.userId : UserId.make("system");

      return [
        new AdChangeApproved({
          adAccountId: state.adAccountId,
          approvedBy,
          approvedWithinCeiling: true,
          ceilingDailyBudgetCapCents: cmd.ceiling.dailyBudgetCapCents,
          ceilingMonthlySpendCents: cmd.ceiling.monthlySpendCeilingCents,
          field: state.field,
          kind: state.kind,
          network: state.network,
          proposalId: cmd.proposalId,
          proposedValue: state.proposedValue,
          targetRef: state.targetRef,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    MarkAdChangeFailed: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "ads:read", "ads:read");

      if (state._tag !== "Existing" || state.workspaceId !== cmd.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "approved" && state.status !== "executing") {
        return [];
      }

      return [
        new AdChangeExecutionFailed({
          errorMessage: cmd.errorMessage,
          proposalId: cmd.proposalId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    MarkAdChangeVerified: Effect.fn(function* (state, cmd) {
      yield* requireWorkspaceAccess(cmd.workspaceId, "ads:read", "ads:read");

      if (state._tag !== "Existing" || state.workspaceId !== cmd.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "approved" && state.status !== "executing") {
        return [];
      }

      return [
        new AdChangeVerified({
          liveVerifiedValue: cmd.liveVerifiedValue,
          previousValueSnapshot: cmd.previousValueSnapshot,
          proposalId: cmd.proposalId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    ProposeAdChange: Effect.fn(function* (state, cmd) {
      const actor = yield* requireWorkspaceAccess(cmd.workspaceId, "ads:propose", "ads:propose");

      if (state._tag !== "Absent") {
        return yield* new ProposalAlreadyExists();
      }

      const proposedByKind: AdProposalActorKind =
        actor._tag === "Member" && actor.via._tag === "Session" ? "member" : "agent";

      return [
        new AdChangeProposed({
          adAccountId: cmd.adAccountId,
          campaignId: cmd.campaignId,
          currentValue: cmd.currentValue,
          estimatedDailySpendDeltaCents: cmd.estimatedDailySpendDeltaCents,
          field: cmd.field,
          kind: cmd.kind,
          linkedPostId: cmd.linkedPostId,
          network: cmd.network,
          proposalId: cmd.proposalId,
          proposedByKind,
          proposedDailyBudgetCents: cmd.proposedDailyBudgetCents,
          proposedValue: cmd.proposedValue,
          rationale: cmd.rationale,
          targetRef: cmd.targetRef,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    RejectAdChange: Effect.fn(function* (state, cmd) {
      const actor = yield* requireHumanOwner(cmd.workspaceId, "reject an ad change proposal");

      if (state._tag !== "Existing" || state.workspaceId !== cmd.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "pendingApproval") {
        return yield* new ProposalNotPending();
      }

      const rejectedBy = actor._tag === "Member" ? actor.userId : UserId.make("system");

      return [
        new AdChangeRejected({
          proposalId: cmd.proposalId,
          reason: cmd.reason,
          rejectedBy,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    RollbackAdChange: Effect.fn(function* (state, cmd) {
      const actor = yield* requireHumanOwner(cmd.workspaceId, "roll back an ad change");

      if (state._tag !== "Existing" || state.workspaceId !== cmd.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "verified" || state.previousValueSnapshot === null) {
        return yield* new ProposalNotVerified();
      }

      const requestedBy = actor._tag === "Member" ? actor.userId : UserId.make("system");

      return [
        new AdChangeRollbackRequested({
          adAccountId: state.adAccountId,
          field: state.field,
          network: state.network,
          previousValueSnapshot: state.previousValueSnapshot,
          proposalId: cmd.proposalId,
          requestedBy,
          targetRef: state.targetRef,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
  },
  evolve: {
    AdChangeApproved: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            approvedBy: event.approvedBy,
            approvedDailyCapCents: event.ceilingDailyBudgetCapCents,
            status: "approved" as const,
          }
        : state,
    AdChangeExecutionFailed: (state) =>
      state._tag === "Existing" ? { ...state, status: "failed" as const } : state,
    AdChangeProposed: (_, event) => ({
      _tag: "Existing" as const,
      adAccountId: event.adAccountId,
      approvedBy: null,
      approvedDailyCapCents: 0,
      campaignId: event.campaignId,
      currentValue: event.currentValue,
      estimatedDailySpendDeltaCents: event.estimatedDailySpendDeltaCents,
      field: event.field,
      kind: event.kind,
      linkedPostId: event.linkedPostId,
      liveVerifiedValue: null,
      network: event.network,
      previousValueSnapshot: null,
      proposalId: event.proposalId,
      proposedByKind: event.proposedByKind,
      proposedDailyBudgetCents: event.proposedDailyBudgetCents,
      proposedValue: event.proposedValue,
      rationale: event.rationale,
      status: "pendingApproval" as const,
      targetRef: event.targetRef,
      workspaceId: event.workspaceId,
    }),
    AdChangeRejected: (state) =>
      state._tag === "Existing" ? { ...state, status: "rejected" as const } : state,
    AdChangeRollbackRequested: (state) =>
      state._tag === "Existing" ? { ...state, status: "rolledBack" as const } : state,
    AdChangeVerified: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            liveVerifiedValue: event.liveVerifiedValue,
            previousValueSnapshot: event.previousValueSnapshot,
            status: "verified" as const,
          }
        : state,
  },
  id: AdChangeProposalId,
  initial: { _tag: "Absent" },
  invariants: {
    ApprovedOrVerifiedAlwaysHasHumanApprover: (state) =>
      state._tag !== "Existing" ||
      (state.status !== "approved" &&
        state.status !== "executing" &&
        state.status !== "verified") ||
      (state.approvedBy !== null && state.proposedDailyBudgetCents <= state.approvedDailyCapCents),
  },
  keyOf: (cmd) => cmd.proposalId,
  reply: {
    ProposeAdChange: (state) => ({
      proposalId: state._tag === "Existing" ? state.proposalId : AdChangeProposalId.make("absent"),
    }),
  },
  state: AdChangeProposalState,
  transitions: {
    RejectedProposalStaysRejected: ({ after, before }) =>
      !(before._tag === "Existing" && before.status === "rejected") ||
      (after._tag === "Existing" && after.status === "rejected"),
    RolledBackProposalStaysRolledBack: ({ after, before }) =>
      !(before._tag === "Existing" && before.status === "rolledBack") ||
      (after._tag === "Existing" && after.status === "rolledBack"),
  },
}) {}
