import * as Domain from "@alchemy.run/domain";
import { AdChangeKind, AdChangeStatus, AdNetwork, AdProposalActorKind } from "@peal/shared/Ads";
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
import {
  requireHumanOwner,
  requireInteractiveHumanOwner,
  requireSystem,
  requireWorkspaceAccess,
} from "../shared/Authorization.ts";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import {
  AdAccount,
  AdAccountCommittedSpendUpdated,
  AdAccountNotFound,
  AdCents,
  computeOtherTargetsCommittedDailyBudget,
  lookupCommittedTargetBudget,
} from "./AdAccount.aggregate.ts";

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
  previousTargetDailyBudgetCents: Schema.optionalKey(AdCents),
  proposalId: AdChangeProposalId,
  proposedDailyBudgetCents: AdCents,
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
  adAccountId: Schema.optionalKey(AdAccountId),
  errorMessage: Schema.NonEmptyString,
  expectedTargetDailyBudgetCents: Schema.optionalKey(AdCents),
  kind: Schema.optionalKey(AdChangeKind),
  previousTargetDailyBudgetCents: Schema.optionalKey(AdCents),
  proposalId: AdChangeProposalId,
  targetRef: Schema.optionalKey(Schema.NonEmptyString),
  workspaceId: WorkspaceId,
}) {}

export class AdChangeRollbackRequested extends Domain.Event("AdChangeRollbackRequested", {
  adAccountId: AdAccountId,
  expectedTargetDailyBudgetCents: Schema.optionalKey(AdCents),
  field: Schema.NonEmptyString,
  kind: Schema.optionalKey(AdChangeKind),
  network: AdNetwork,
  previousTargetDailyBudgetCents: Schema.optionalKey(AdCents),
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
  events: [AdChangeApproved, AdAccountCommittedSpendUpdated],
  input: {
    adAccountId: AdAccountId,
    proposalId: AdChangeProposalId,
    remainingDaysInMonth: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ maximum: 31, minimum: 1 })),
    ),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [
    Forbidden,
    HumanSessionRequired,
    AdAccountNotFound,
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
    emergencyCapExempt: Schema.optionalKey(Schema.Literal(true)),
    estimatedDailySpendDeltaCents: Schema.Int,
    field: Schema.NonEmptyString,
    kind: AdChangeKind,
    linkedPostId: Schema.NullOr(PostId),
    liveVerifiedValue: Schema.NullOr(Schema.String),
    network: AdNetwork,
    previousTargetDailyBudgetCents: Schema.optionalKey(AdCents),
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
    RejectAdChange,
    MarkAdChangeVerified,
    MarkAdChangeFailed,
    RollbackAdChange,
  ],
  decide: {
    MarkAdChangeFailed: Effect.fn(function* (state, cmd) {
      yield* requireSystem("mark an ad change failed");

      if (state._tag !== "Existing" || state.workspaceId !== cmd.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "approved" && state.status !== "executing") {
        return [];
      }

      return [
        new AdChangeExecutionFailed({
          adAccountId: state.adAccountId,
          errorMessage: cmd.errorMessage,
          expectedTargetDailyBudgetCents:
            state.kind === "pauseCampaign" ? 0 : state.proposedDailyBudgetCents,
          kind: state.kind,
          ...(state.previousTargetDailyBudgetCents !== undefined
            ? { previousTargetDailyBudgetCents: state.previousTargetDailyBudgetCents }
            : {}),
          proposalId: cmd.proposalId,
          targetRef: state.targetRef,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    MarkAdChangeVerified: Effect.fn(function* (state, cmd) {
      yield* requireSystem("mark an ad change verified");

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
          expectedTargetDailyBudgetCents:
            state.kind === "pauseCampaign" ? 0 : state.proposedDailyBudgetCents,
          field: state.field,
          kind: state.kind,
          network: state.network,
          ...(state.previousTargetDailyBudgetCents !== undefined
            ? { previousTargetDailyBudgetCents: state.previousTargetDailyBudgetCents }
            : {}),
          previousValueSnapshot: state.previousValueSnapshot,
          proposalId: cmd.proposalId,
          requestedBy,
          targetRef: state.targetRef,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
  },
  events: [AdChangeApproved],
  evolve: {
    AdChangeApproved: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            approvedBy: event.approvedBy,
            approvedDailyCapCents: event.ceilingDailyBudgetCapCents,
            ...(event.kind === "pauseCampaign" || event.kind === "addNegativeKeyword"
              ? { emergencyCapExempt: true as const }
              : {}),
            ...(event.previousTargetDailyBudgetCents !== undefined
              ? { previousTargetDailyBudgetCents: event.previousTargetDailyBudgetCents }
              : {}),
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
      (state.approvedBy !== null &&
        (state.emergencyCapExempt === true ||
          state.proposedDailyBudgetCents <= state.approvedDailyCapCents)),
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

/**
 * Atomic cross-aggregate decision approving an `AdChangeProposal` against the authoritative
 * `AdAccount` state (`writesApproved`, owner spend caps, and synced month spend) — callers
 * cannot spoof account status, ceilings, or current month spend.
 */
export class ApproveAdChangeDecision extends Domain.Decision(ApproveAdChange, {
  reads: { account: AdAccount, proposal: AdChangeProposal },
  keyOf: (cmd) => ({ account: cmd.adAccountId, proposal: cmd.proposalId }),
  decide: ({ account, proposal }, cmd) =>
    Effect.gen(function* () {
      // STRICT HUMAN-ONLY OWNER GATE: API keys, MCP agents, and System workers can NEVER approve ad spend!
      const actor = yield* requireInteractiveHumanOwner(
        cmd.workspaceId,
        "approve an ad change proposal",
      );

      if (
        proposal.state._tag !== "Existing" ||
        proposal.state.workspaceId !== cmd.workspaceId ||
        proposal.state.adAccountId !== cmd.adAccountId
      ) {
        return yield* new ProposalNotFound();
      }

      if (proposal.state.status !== "pendingApproval") {
        return yield* new ProposalNotPending();
      }

      if (account.state._tag !== "Connected" || account.state.workspaceId !== cmd.workspaceId) {
        return yield* new AdAccountNotFound();
      }

      if (account.state.status !== "writesApproved") {
        return yield* new AdAccountNotApprovedForWrites();
      }

      const existingProposal = proposal.state;
      const connectedAccount = account.state;
      const previousTargetDailyBudgetCents = lookupCommittedTargetBudget(
        connectedAccount.committedTargetBudgets,
        existingProposal.targetRef,
      );

      const makeApprovedEvent = (recordPreviousTargetBudget: boolean) =>
        proposal.record(
          new AdChangeApproved({
            adAccountId: existingProposal.adAccountId,
            approvedBy: actor.userId,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: connectedAccount.ceiling.dailyBudgetCapCents,
            ceilingMonthlySpendCents: connectedAccount.ceiling.monthlySpendCeilingCents,
            field: existingProposal.field,
            kind: existingProposal.kind,
            network: existingProposal.network,
            ...(recordPreviousTargetBudget ? { previousTargetDailyBudgetCents } : {}),
            proposalId: cmd.proposalId,
            proposedDailyBudgetCents: existingProposal.proposedDailyBudgetCents,
            proposedValue: existingProposal.proposedValue,
            targetRef: existingProposal.targetRef,
            workspaceId: cmd.workspaceId,
          }),
        );

      // Adding a negative keyword never increases or changes committed campaign spend, so it
      // stays approvable even when daily/monthly spend ceilings are $0 or exceeded.
      if (existingProposal.kind === "addNegativeKeyword") {
        return [makeApprovedEvent(false)];
      }

      // Subtract this target's prior committed daily budget once so updating, lowering, or
      // pausing the SAME campaign replaces its slot rather than double-counting it, while
      // separate campaigns still accumulate against the account's monthly spend ceiling.
      const otherTargetsCommitted = computeOtherTargetsCommittedDailyBudget(
        connectedAccount.committedDailyBudgetCents,
        connectedAccount.committedTargetBudgets,
        existingProposal.targetRef,
      );

      // Emergency stop: pausing a runaway campaign must ALWAYS be approvable even when the owner
      // dropped dailyBudgetCapCents to $0 or MTD spend already exceeded the monthly ceiling.
      if (existingProposal.kind === "pauseCampaign") {
        return [
          makeApprovedEvent(true),
          account.record(
            new AdAccountCommittedSpendUpdated({
              adAccountId: existingProposal.adAccountId,
              committedDailyBudgetCents: otherTargetsCommitted,
              targetDailyBudgetCents: 0,
              targetRef: existingProposal.targetRef,
              workspaceId: cmd.workspaceId,
            }),
          ),
        ];
      }

      if (
        (existingProposal.kind === "resumeCampaign" ||
          existingProposal.kind === "boostOrganicPost") &&
        existingProposal.proposedDailyBudgetCents <= 0
      ) {
        return yield* new Forbidden({
          reason:
            "Resuming a campaign or boosting a post requires specifying a positive daily budget so spend caps can be verified.",
        });
      }

      if (
        existingProposal.proposedDailyBudgetCents > connectedAccount.ceiling.dailyBudgetCapCents
      ) {
        return yield* new AdSpendCeilingExceeded({
          dailyBudgetCapCents: connectedAccount.ceiling.dailyBudgetCapCents,
          monthlySpendCeilingCents: connectedAccount.ceiling.monthlySpendCeilingCents,
          proposedDailyBudgetCents: existingProposal.proposedDailyBudgetCents,
        });
      }

      // Always use server-computed remaining UTC days attached to CurrentActor by Session
      // middleware (falling back to conservative full-month 31 days when unset) — NEVER trust
      // client-supplied `cmd.remainingDaysInMonth`.
      const serverRemainingDays = actor.remainingDaysInMonth ?? 31;

      // Daily cap (`proposedDailyBudgetCents <= dailyBudgetCapCents`) is already verified above,
      // and all three spend inputs are non-negative (`AdCents` / `1..31` days).
      const projectedMonthSpendCents =
        connectedAccount.currentMonthSpendCents +
        (otherTargetsCommitted + existingProposal.proposedDailyBudgetCents) * serverRemainingDays;

      if (projectedMonthSpendCents > connectedAccount.ceiling.monthlySpendCeilingCents) {
        return yield* new AdSpendCeilingExceeded({
          dailyBudgetCapCents: connectedAccount.ceiling.dailyBudgetCapCents,
          monthlySpendCeilingCents: connectedAccount.ceiling.monthlySpendCeilingCents,
          proposedDailyBudgetCents: existingProposal.proposedDailyBudgetCents,
        });
      }

      return [
        makeApprovedEvent(true),
        account.record(
          new AdAccountCommittedSpendUpdated({
            adAccountId: existingProposal.adAccountId,
            committedDailyBudgetCents:
              otherTargetsCommitted + existingProposal.proposedDailyBudgetCents,
            targetDailyBudgetCents: existingProposal.proposedDailyBudgetCents,
            targetRef: existingProposal.targetRef,
            workspaceId: cmd.workspaceId,
          }),
        ),
      ];
    }),
}) {}
