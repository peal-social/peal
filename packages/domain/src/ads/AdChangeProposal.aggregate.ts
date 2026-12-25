import * as Domain from "@alchemy.run/domain";
import {
  AdChangeKind,
  AdChangeStatus,
  AdNetwork,
  AdProposalActorKind,
  hasInvalidMetaSpecialAdCategories,
  MetaAdComplianceFields,
  missingMetaEuDsaDisclosure,
  passesMonthlyCeiling,
} from "@peal/shared/Ads";
import {
  AdAccountId,
  AdCampaignId,
  AdChangeProposalId,
  PostId,
  UserId,
  WorkspaceId,
} from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Actor, MemberActor } from "../shared/Actor.ts";
import {
  requireHumanOwner,
  requireInteractiveHumanOwner,
  requireSystem,
  requireWorkspaceAccess,
} from "../shared/Authorization.ts";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { WorkspaceListFull } from "../shared/WorkspaceListLimits.ts";
import {
  AdAccount,
  AdAccountCommittedSpendUpdated,
  AdAccountCurrencyUnknown,
  AdAccountNotApprovedForWrites,
  AdAccountNotFound,
  AdCents,
  AdRunningBudgetsUnread,
  AdSpendCeilingExceeded,
  budgetBaselineOver24h,
  committedBudgetsOf,
  dailyBudgetBefore,
  dailyBudgetOf,
  exceeds24hBudgetChange,
  higherDailyBudget,
  isSharedBudget,
  reachedCampaignCreationLimit,
  spendsSharedBudget,
  totalDailyBudgetWhile,
} from "./AdAccount.aggregate.ts";
import type { AdAccountState, CommittedBudgets, DailyBudgetChange } from "./AdAccount.aggregate.ts";

const NullableAdCampaignId = Schema.NullOr(AdCampaignId);
const NullablePostId = Schema.NullOr(PostId);

export class ProposalAlreadyExists extends Domain.Rejection("ProposalAlreadyExists") {}
export class ProposalNotFound extends Domain.Rejection("ProposalNotFound") {}
export class ProposalNotPending extends Domain.Rejection("ProposalNotPending") {}
export class ProposalNotVerified extends Domain.Rejection("ProposalNotVerified") {}
/** The approval was given for another daily budget than the one the proposal would set. */
export class AdChangeAmountMismatch extends Domain.Rejection("AdChangeAmountMismatch", {
  proposedDailyBudgetCents: AdCents,
}) {}
/** Peal has not read the campaign's current daily budget from the ad network. */
export class AdBudgetUnverified extends Domain.Rejection("AdBudgetUnverified") {}
export class AdBudgetChangeLimitExceeded extends Domain.Rejection("AdBudgetChangeLimitExceeded", {
  /** The daily budget 24 hours ago, or now when nothing changed since. */
  baselineDailyBudgetCents: AdCents,
  max24hBudgetDeltaPct: Schema.Int,
  proposedDailyBudgetCents: AdCents,
}) {}
export class AdCampaignCreationLimitReached extends Domain.Rejection(
  "AdCampaignCreationLimitReached",
  { maxCampaignsCreatedPer24h: Schema.Int },
) {}
/** The proposal omits required Meta EU DSA disclosures or combines invalid Special Ad Categories. */
export class InvalidAdCompliance extends Domain.Rejection("InvalidAdCompliance", {
  reason: Schema.NonEmptyString,
}) {}

const ProposerIdentity = {
  /** The API key or MCP client that sent the proposal. Absent for a signed-in person. */
  proposedByCredentialId: Schema.optionalKey(Schema.NonEmptyString),
  proposedByUserId: Schema.optionalKey(UserId),
};

export class AdChangeProposed extends Domain.Event("AdChangeProposed", {
  adAccountId: AdAccountId,
  campaignId: NullableAdCampaignId,
  currentValue: Schema.String,
  estimatedDailySpendDeltaCents: Schema.Int,
  field: Schema.NonEmptyString,
  kind: AdChangeKind,
  linkedPostId: NullablePostId,
  ...MetaAdComplianceFields,
  network: AdNetwork,
  proposalId: AdChangeProposalId,
  ...ProposerIdentity,
  proposedByKind: AdProposalActorKind,
  proposedDailyBudgetCents: AdCents,
  proposedValue: Schema.String,
  rationale: Schema.NonEmptyString,
  targetRef: Schema.NonEmptyString,
  workspaceId: WorkspaceId,
}) {}

/** What the ad network answered when Peal read the campaign a proposal is about. */
const CurrentBudgetFields = {
  /** The network's own id for the budget. Two campaigns can share one. */
  budgetRef: Schema.NonEmptyString,
  campaignActive: Schema.Boolean,
  /** `0` when the campaign has no daily budget of its own. */
  currentDailyBudgetCents: AdCents,
};

export class AdChangeCurrentBudgetRead extends Domain.Event("AdChangeCurrentBudgetRead", {
  ...CurrentBudgetFields,
  proposalId: AdChangeProposalId,
  workspaceId: WorkspaceId,
}) {}

export class AdChangeApproved extends Domain.Event("AdChangeApproved", {
  adAccountId: AdAccountId,
  approvedBy: UserId,
  approvedWithinCeiling: Schema.Literal(true),
  ceilingDailyBudgetCapCents: AdCents,
  ceilingMonthlySpendCents: AdCents,
  /** What the budget is counted under in the account. Absent before new campaigns had their own. */
  commitmentRef: Schema.optionalKey(Schema.NonEmptyString),
  /** The live budget the change starts from, `0` if unread. The executor refuses to write if it moved. */
  currentDailyBudgetCents: Schema.optionalKey(AdCents),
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
  adAccountId: Schema.optionalKey(AdAccountId),
  network: Schema.optionalKey(AdNetwork),
  proposalId: AdChangeProposalId,
  reason: Schema.String,
  rejectedBy: UserId,
  workspaceId: WorkspaceId,
}) {}

export class AdChangeVerified extends Domain.Event("AdChangeVerified", {
  adAccountId: Schema.optionalKey(AdAccountId),
  liveVerifiedValue: Schema.String,
  network: Schema.optionalKey(AdNetwork),
  previousValueSnapshot: Schema.String,
  proposalId: AdChangeProposalId,
  workspaceId: WorkspaceId,
}) {}

export class AdChangeExecutionFailed extends Domain.Event("AdChangeExecutionFailed", {
  adAccountId: Schema.optionalKey(AdAccountId),
  /** Set when the account settles the change itself. Absent on an approval from before it did. */
  commitmentRef: Schema.optionalKey(Schema.NonEmptyString),
  errorMessage: Schema.NonEmptyString,
  expectedTargetDailyBudgetCents: Schema.optionalKey(AdCents),
  kind: Schema.optionalKey(AdChangeKind),
  network: Schema.optionalKey(AdNetwork),
  previousTargetDailyBudgetCents: Schema.optionalKey(AdCents),
  proposalId: AdChangeProposalId,
  targetRef: Schema.optionalKey(Schema.NonEmptyString),
  workspaceId: WorkspaceId,
}) {}

export class AdChangeRollbackRequested extends Domain.Event("AdChangeRollbackRequested", {
  adAccountId: AdAccountId,
  /** Set when the account settles the rollback itself. Absent on one from before it did. */
  commitmentRef: Schema.optionalKey(Schema.NonEmptyString),
  /** What to count again if the rollback fails. Set when the rollback raises spend. */
  committedDailyBudgetBeforeCents: Schema.optionalKey(AdCents),
  /** The budget a rollback starts from. If the live one is another, it may only go down. */
  currentDailyBudgetCents: Schema.optionalKey(AdCents),
  expectedTargetDailyBudgetCents: Schema.optionalKey(AdCents),
  field: Schema.NonEmptyString,
  kind: Schema.optionalKey(AdChangeKind),
  /** The highest daily budget the rollback may leave running. */
  maxDailyBudgetCents: Schema.optionalKey(AdCents),
  network: AdNetwork,
  previousTargetDailyBudgetCents: Schema.optionalKey(AdCents),
  previousValueSnapshot: Schema.String,
  proposalId: AdChangeProposalId,
  requestedBy: UserId,
  targetRef: Schema.NonEmptyString,
  twoPhase: Schema.optionalKey(Schema.Literal(true)),
  workspaceId: WorkspaceId,
}) {}

export class AdChangeRolledBack extends Domain.Event("AdChangeRolledBack", {
  adAccountId: Schema.optionalKey(AdAccountId),
  network: Schema.optionalKey(AdNetwork),
  proposalId: AdChangeProposalId,
  workspaceId: WorkspaceId,
}) {}

export class AdChangeRollbackFailed extends Domain.Event("AdChangeRollbackFailed", {
  adAccountId: Schema.optionalKey(AdAccountId),
  errorMessage: Schema.NonEmptyString,
  network: Schema.optionalKey(AdNetwork),
  proposalId: AdChangeProposalId,
  workspaceId: WorkspaceId,
}) {}

/** Longest text of a proposal, in UTF-16 code units. `WorkspaceAds` lists every proposal. */
export const maxAdChangeTextLength = 5000;

export const AdChangeTextInput = Schema.String.check(Schema.isMaxLength(maxAdChangeTextLength));

export class ProposeAdChange extends Domain.Command("ProposeAdChange", {
  events: [AdChangeProposed],
  input: {
    adAccountId: AdAccountId,
    campaignId: NullableAdCampaignId,
    currentValue: AdChangeTextInput,
    estimatedDailySpendDeltaCents: Schema.Int,
    field: AdChangeTextInput.check(Schema.isMinLength(1)),
    kind: AdChangeKind,
    linkedPostId: NullablePostId,
    ...MetaAdComplianceFields,
    network: AdNetwork,
    proposalId: AdChangeProposalId,
    proposedDailyBudgetCents: AdCents,
    proposedValue: AdChangeTextInput,
    rationale: AdChangeTextInput.check(Schema.isMinLength(1)),
    targetRef: AdChangeTextInput.check(Schema.isMinLength(1)),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ProposalAlreadyExists, WorkspaceListFull, InvalidAdCompliance],
  reply: { proposalId: AdChangeProposalId },
}) {}

/** Records the live budget the server read for a proposal. */
export class RecordAdChangeCurrentBudget extends Domain.Command("RecordAdChangeCurrentBudget", {
  events: [AdChangeCurrentBudgetRead],
  input: {
    ...CurrentBudgetFields,
    proposalId: AdChangeProposalId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ProposalNotFound],
}) {}

export class ApproveAdChange extends Domain.Command("ApproveAdChange", {
  events: [AdChangeApproved, AdAccountCommittedSpendUpdated],
  input: {
    adAccountId: AdAccountId,
    /** The daily budget the owner saw. The approval is refused if the proposal sets another. */
    expectedDailyBudgetCents: AdCents,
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
    AdAccountCurrencyUnknown,
    AdRunningBudgetsUnread,
    AdSpendCeilingExceeded,
    AdChangeAmountMismatch,
    AdBudgetUnverified,
    AdBudgetChangeLimitExceeded,
    AdCampaignCreationLimitReached,
  ],
}) {}

export class RejectAdChange extends Domain.Command("RejectAdChange", {
  events: [AdChangeRejected],
  input: {
    proposalId: AdChangeProposalId,
    reason: AdChangeTextInput,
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
    /** Set when the ad network may have made the change anyway. */
    mayHaveRun: Schema.optionalKey(Schema.Literal(true)),
    proposalId: AdChangeProposalId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ProposalNotFound],
}) {}

export class RollbackAdChange extends Domain.Command("RollbackAdChange", {
  events: [AdChangeRollbackRequested, AdAccountCommittedSpendUpdated],
  input: {
    adAccountId: AdAccountId,
    proposalId: AdChangeProposalId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [
    Forbidden,
    HumanSessionRequired,
    ProposalNotFound,
    ProposalNotVerified,
    AdAccountNotFound,
    AdAccountNotApprovedForWrites,
    AdAccountCurrencyUnknown,
    AdRunningBudgetsUnread,
    AdSpendCeilingExceeded,
    AdBudgetChangeLimitExceeded,
  ],
}) {}

export class MarkAdChangeRolledBack extends Domain.Command("MarkAdChangeRolledBack", {
  events: [AdChangeRolledBack],
  input: {
    proposalId: AdChangeProposalId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ProposalNotFound],
}) {}

export class MarkAdChangeRollbackFailed extends Domain.Command("MarkAdChangeRollbackFailed", {
  events: [AdChangeRollbackFailed],
  input: {
    errorMessage: Schema.NonEmptyString,
    proposalId: AdChangeProposalId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ProposalNotFound],
}) {}

/** What the ad network answered when the proposal came in. `budgetRef` is empty until then. */
const LiveBudget = Schema.Struct({
  budgetRef: Schema.String,
  dailyBudgetCents: AdCents,
  /** The same budget while the campaign runs, `0` while it is paused. */
  runningDailyBudgetCents: AdCents,
});
const UNREAD_BUDGET: typeof LiveBudget.Type = {
  budgetRef: "",
  dailyBudgetCents: 0,
  runningDailyBudgetCents: 0,
};

export const AdChangeProposalState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Existing", {
    adAccountId: AdAccountId,
    approvedBy: Schema.NullOr(UserId),
    approvedDailyCapCents: AdCents,
    campaignId: NullableAdCampaignId,
    /** What its budget is counted under in the account. Empty in state saved before this existed. */
    commitmentRef: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(""))),
    currentValue: Schema.String,
    emergencyCapExempt: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
    estimatedDailySpendDeltaCents: Schema.Int,
    field: Schema.NonEmptyString,
    kind: AdChangeKind,
    linkedPostId: NullablePostId,
    liveBudget: LiveBudget.pipe(Schema.withDecodingDefaultKey(Effect.succeed(UNREAD_BUDGET))),
    liveVerifiedValue: Schema.NullOr(Schema.String),
    ...MetaAdComplianceFields,
    network: AdNetwork,
    previousTargetDailyBudgetCents: Schema.optional(AdCents),
    previousValueSnapshot: Schema.NullOr(Schema.String),
    proposalId: AdChangeProposalId,
    ...ProposerIdentity,
    proposedByKind: AdProposalActorKind,
    proposedDailyBudgetCents: AdCents,
    proposedValue: Schema.String,
    rationale: Schema.NonEmptyString,
    rollbackInFlight: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
    /** The `seq` of the last event that asked for a rollback. An earlier one can't run any more. */
    rollbackRequestSeq: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
    status: AdChangeStatus,
    targetRef: Schema.NonEmptyString,
    workspaceId: WorkspaceId,
  }),
]);
export type AdChangeProposalState = typeof AdChangeProposalState.Type;

const CREATED_CAMPAIGN = "delete:";

const createsCampaign = (kind: AdChangeKind): boolean =>
  kind === "createPausedCampaign" || kind === "boostOrganicPost";

/** An approval and its rollback are two changes to the account. */
export const rollbackChangeId = (proposalId: AdChangeProposalId): string =>
  `rollback:${proposalId}`;

/**
 * What a change is counted under: the campaign it is about, the proposal while a new campaign has no
 * id, and that campaign's own id once it exists. Changes approved before new campaigns were counted
 * on their own are counted under the target.
 */
export const commitmentRefOf = (change: {
  readonly commitmentRef: string;
  readonly kind: AdChangeKind;
  readonly previousValueSnapshot: string | null;
  readonly targetRef: string;
}): string => {
  const createdId =
    change.commitmentRef !== "" &&
    createsCampaign(change.kind) &&
    change.previousValueSnapshot?.startsWith(CREATED_CAMPAIGN) === true
      ? change.previousValueSnapshot.slice(CREATED_CAMPAIGN.length)
      : "";

  return createdId || change.commitmentRef || change.targetRef;
};

/** The network's id for the budget a change moves. An older change only knows its target. */
const budgetRefOf = (change: {
  readonly liveBudget: { readonly budgetRef: string };
  readonly targetRef: string;
}): string => change.liveBudget.budgetRef || change.targetRef;

interface Proposer {
  readonly proposedByCredentialId?: string;
  readonly proposedByKind: AdProposalActorKind;
  readonly proposedByUserId?: UserId;
}

/** Who sent a proposal, read from the credential and never from the proposal itself. */
const proposerOf = (actor: Actor): Proposer => {
  if (actor._tag !== "Member") {
    return { proposedByKind: "agent" };
  }

  if (actor.via._tag === "Session") {
    return { proposedByKind: "member", proposedByUserId: actor.userId };
  }

  return {
    proposedByCredentialId: actor.via._tag === "ApiKey" ? actor.via.apiKeyId : actor.via.clientId,
    proposedByKind: "agent",
    proposedByUserId: actor.userId,
  };
};

/**
 * The remaining UTC days the server put on `CurrentActor` (31 when unset). NEVER the client-supplied
 * `remainingDaysInMonth`.
 */
const remainingDaysOf = (actor: MemberActor): number => actor.remainingDaysInMonth ?? 31;

export class AdChangeProposal extends Domain.Aggregate("AdChangeProposal", {
  commands: [
    ProposeAdChange,
    RecordAdChangeCurrentBudget,
    RejectAdChange,
    MarkAdChangeVerified,
    MarkAdChangeFailed,
    MarkAdChangeRolledBack,
    MarkAdChangeRollbackFailed,
  ],
  decide: {
    MarkAdChangeFailed: Effect.fn(function* (state, cmd) {
      yield* requireSystem("mark an ad change failed");

      if (state._tag !== "Existing" || state.workspaceId !== cmd.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "approved") {
        return [];
      }

      const expectedTargetDailyBudgetCents =
        state.kind === "pauseCampaign" ? 0 : state.proposedDailyBudgetCents;

      return [
        new AdChangeExecutionFailed({
          adAccountId: state.adAccountId,
          ...(state.commitmentRef !== "" ? { commitmentRef: commitmentRefOf(state) } : {}),
          errorMessage: cmd.errorMessage,
          expectedTargetDailyBudgetCents,
          kind: state.kind,
          network: state.network,
          ...(state.previousTargetDailyBudgetCents !== undefined
            ? {
                // Until a sync tells which one runs, the campaign counts for the higher budget. A
                // new campaign starts paused, so it spends nothing either way.
                previousTargetDailyBudgetCents:
                  cmd.mayHaveRun === true && !createsCampaign(state.kind)
                    ? Math.max(state.previousTargetDailyBudgetCents, expectedTargetDailyBudgetCents)
                    : state.previousTargetDailyBudgetCents,
              }
            : {}),
          proposalId: cmd.proposalId,
          targetRef: state.targetRef,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    MarkAdChangeRollbackFailed: Effect.fn(function* (state, cmd) {
      yield* requireSystem("mark an ad change rollback failed");

      if (state._tag !== "Existing" || state.workspaceId !== cmd.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "executing" || !state.rollbackInFlight) {
        return [];
      }

      return [
        new AdChangeRollbackFailed({
          adAccountId: state.adAccountId,
          errorMessage: cmd.errorMessage,
          network: state.network,
          proposalId: cmd.proposalId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    MarkAdChangeRolledBack: Effect.fn(function* (state, cmd) {
      yield* requireSystem("mark an ad change rolled back");

      if (state._tag !== "Existing" || state.workspaceId !== cmd.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "executing" || !state.rollbackInFlight) {
        return [];
      }

      return [
        new AdChangeRolledBack({
          adAccountId: state.adAccountId,
          network: state.network,
          proposalId: cmd.proposalId,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
    MarkAdChangeVerified: Effect.fn(function* (state, cmd) {
      yield* requireSystem("mark an ad change verified");

      if (state._tag !== "Existing" || state.workspaceId !== cmd.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "approved") {
        return [];
      }

      return [
        new AdChangeVerified({
          adAccountId: state.adAccountId,
          liveVerifiedValue: cmd.liveVerifiedValue,
          network: state.network,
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

      if (hasInvalidMetaSpecialAdCategories(cmd)) {
        return yield* new InvalidAdCompliance({
          reason:
            'Meta Special Ad Category "NONE" cannot be combined with other special ad categories.',
        });
      }

      if (missingMetaEuDsaDisclosure(cmd)) {
        return yield* new InvalidAdCompliance({
          reason:
            "Meta ads targeting EU/EEA territories require both dsaBeneficiary and dsaPayor under the EU Digital Services Act (DSA).",
        });
      }

      const cmdFields: { readonly [K in keyof ProposeAdChange]: ProposeAdChange[K] } = cmd;

      return [
        new AdChangeProposed({
          ...cmdFields,
          _tag: "AdChangeProposed",
          ...proposerOf(actor),
        }),
      ];
    }),
    RecordAdChangeCurrentBudget: Effect.fn(function* (state, cmd) {
      yield* requireSystem("record an ad campaign's current budget");

      if (state._tag !== "Existing" || state.workspaceId !== cmd.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "pendingApproval" || state.liveBudget.budgetRef !== "") {
        return [];
      }

      return [
        new AdChangeCurrentBudgetRead({
          budgetRef: cmd.budgetRef,
          campaignActive: cmd.campaignActive,
          currentDailyBudgetCents: cmd.currentDailyBudgetCents,
          proposalId: cmd.proposalId,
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
          adAccountId: state.adAccountId,
          network: state.network,
          proposalId: cmd.proposalId,
          reason: cmd.reason,
          rejectedBy,
          workspaceId: cmd.workspaceId,
        }),
      ];
    }),
  },
  events: [AdChangeApproved, AdChangeRollbackRequested],
  evolve: {
    AdChangeApproved: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            approvedBy: event.approvedBy,
            approvedDailyCapCents: event.ceilingDailyBudgetCapCents,
            commitmentRef: event.commitmentRef ?? "",
            emergencyCapExempt:
              event.kind === "pauseCampaign" || event.kind === "addNegativeKeyword",
            previousTargetDailyBudgetCents: event.previousTargetDailyBudgetCents,
            status: "approved" as const,
          }
        : state,
    AdChangeCurrentBudgetRead: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            liveBudget: {
              budgetRef: event.budgetRef,
              dailyBudgetCents: event.currentDailyBudgetCents,
              runningDailyBudgetCents: event.campaignActive ? event.currentDailyBudgetCents : 0,
            },
          }
        : state,
    AdChangeExecutionFailed: (state) =>
      state._tag === "Existing" ? { ...state, status: "failed" as const } : state,
    AdChangeProposed: (_, event) => {
      const eventFields: { readonly [K in keyof AdChangeProposed]: AdChangeProposed[K] } = event;

      return {
        ...eventFields,
        _tag: "Existing" as const,
        approvedBy: null,
        approvedDailyCapCents: 0,
        commitmentRef: "",
        emergencyCapExempt: false,
        liveBudget: UNREAD_BUDGET,
        liveVerifiedValue: null,
        previousValueSnapshot: null,
        rollbackInFlight: false,
        rollbackRequestSeq: 0,
        status: "pendingApproval" as const,
      };
    },
    AdChangeRejected: (state) =>
      state._tag === "Existing" ? { ...state, status: "rejected" as const } : state,
    AdChangeRollbackFailed: (state) =>
      state._tag === "Existing"
        ? { ...state, rollbackInFlight: false, status: "verified" as const }
        : state,
    AdChangeRollbackRequested: (state, event, { seq }) => {
      if (state._tag !== "Existing") {
        return state;
      }

      if (event.twoPhase === true) {
        return {
          ...state,
          rollbackInFlight: true,
          rollbackRequestSeq: seq,
          status: "executing" as const,
        };
      }

      return { ...state, rollbackInFlight: false, status: "rolledBack" as const };
    },
    AdChangeRolledBack: (state) =>
      state._tag === "Existing"
        ? { ...state, rollbackInFlight: false, status: "rolledBack" as const }
        : state,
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
        (state.emergencyCapExempt ||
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

type ConnectedAdAccount = Extract<AdAccountState, { readonly _tag: "Connected" }>;
type ExistingProposal = Extract<AdChangeProposalState, { readonly _tag: "Existing" }>;

/** The proposal an owner decides about, as long as it is one of this account and workspace. */
const requireProposal = Effect.fnUntraced(function* (
  proposal: AdChangeProposalState,
  cmd: { readonly adAccountId: AdAccountId; readonly workspaceId: WorkspaceId },
) {
  if (
    proposal._tag !== "Existing" ||
    proposal.workspaceId !== cmd.workspaceId ||
    proposal.adAccountId !== cmd.adAccountId
  ) {
    return yield* new ProposalNotFound();
  }

  return proposal;
});

/** The account a decision writes to, as long as its owner allows writes. */
const requireWritableAccount = Effect.fnUntraced(function* (
  account: AdAccountState,
  workspaceId: WorkspaceId,
) {
  if (account._tag !== "Connected" || account.workspaceId !== workspaceId) {
    return yield* new AdAccountNotFound();
  }

  if (account.status !== "writesApproved") {
    return yield* new AdAccountNotApprovedForWrites();
  }

  return account;
});

/** Refuses a change that, with every other one in the last 24 hours, moves a budget too far. */
const requireWithin24hLimit = Effect.fnUntraced(function* (
  account: ConnectedAdAccount,
  change: DailyBudgetChange,
  nowMs: number,
) {
  const { max24hBudgetDeltaPct } = account.changeLimits;

  if (exceeds24hBudgetChange(account.recentBudgetChanges, change, max24hBudgetDeltaPct, nowMs)) {
    return yield* new AdBudgetChangeLimitExceeded({
      baselineDailyBudgetCents: budgetBaselineOver24h(
        account.recentBudgetChanges,
        change,
        max24hBudgetDeltaPct,
        nowMs,
      ),
      max24hBudgetDeltaPct,
      proposedDailyBudgetCents: change.toDailyBudgetCents,
    });
  }
});

const spendCeilingExceeded = (account: ConnectedAdAccount, proposedDailyBudgetCents: number) =>
  new AdSpendCeilingExceeded({
    dailyBudgetCapCents: account.ceiling.dailyBudgetCapCents,
    monthlySpendCeilingCents: account.ceiling.monthlySpendCeilingCents,
    proposedDailyBudgetCents,
  });

/** Refuses to add spend until a sync read what runs, or when the month would pass the ceiling. */
const requireMonthlyRoom = Effect.fnUntraced(function* (
  account: ConnectedAdAccount,
  actor: MemberActor,
  budget: {
    /** The account's daily total with this change. */
    readonly committedDailyBudgetCents: number;
    readonly proposedDailyBudgetCents: number;
  },
) {
  if (!account.runningBudgetsRead) {
    return yield* new AdRunningBudgetsUnread();
  }

  if (
    passesMonthlyCeiling({
      dailyBudgetCents: budget.committedDailyBudgetCents,
      monthlySpendCeilingCents: account.ceiling.monthlySpendCeilingCents,
      remainingDays: remainingDaysOf(actor),
      spentCents: account.currentMonthSpendCents,
    })
  ) {
    return yield* spendCeilingExceeded(account, budget.proposedDailyBudgetCents);
  }
});

/** What an approval makes a campaign count for, and under which id. */
const commitmentOfApproval = (budgets: CommittedBudgets, proposal: ExistingProposal) => {
  const { liveBudget } = proposal;
  const pauses = proposal.kind === "pauseCampaign";
  // Campaigns that share a budget count once, under it. Pausing one leaves the others on it.
  const existingRef =
    !pauses && isSharedBudget(budgets, liveBudget.budgetRef)
      ? liveBudget.budgetRef
      : proposal.targetRef;
  // A campaign Peal creates has no id yet, and `targetRef` is only what the proposer wrote. Count
  // it under the proposal, so it can never replace what a running campaign has committed.
  const commitmentRef = createsCampaign(proposal.kind)
    ? `proposal:${proposal.proposalId}`
    : existingRef;
  const runningDailyBudgetCents =
    pauses &&
    spendsSharedBudget(budgets, {
      budgetRef: liveBudget.budgetRef,
      targetRef: proposal.targetRef,
    })
      ? 0
      : liveBudget.runningDailyBudgetCents;

  return {
    commitmentRef,
    // Until the change ran, the campaign counts for the higher budget. The room a pause or a lower
    // budget makes is only there once the ad network has it.
    heldDailyBudgetCents: higherDailyBudget(
      runningDailyBudgetCents,
      pauses ? 0 : proposal.proposedDailyBudgetCents,
    ),
    // What the campaign counts for if this change fails.
    previousTargetDailyBudgetCents: dailyBudgetBefore(
      budgets,
      commitmentRef,
      runningDailyBudgetCents,
    ),
  };
};

/**
 * Lowering a budget that counts already never adds spend, so it stays possible when the campaigns
 * that already run are past the ceiling, or were never read. The live budget can be under the one
 * that counts: raising it from there does add spend.
 */
const lowersCountedBudget = (
  { kind, liveBudget, proposedDailyBudgetCents }: ExistingProposal,
  countedDailyBudgetCents: number,
): boolean =>
  kind === "updateBudget" &&
  proposedDailyBudgetCents < countedDailyBudgetCents &&
  proposedDailyBudgetCents <= liveBudget.dailyBudgetCents;

/** Refuses an amount Peal can't check, or one above the owner's daily cap. */
const requireAllowedDailyBudget = Effect.fnUntraced(function* (
  account: ConnectedAdAccount,
  proposal: ExistingProposal,
) {
  // Fail closed on spend-bearing writes while account currency is unknown (legacy accounts
  // must have their native ISO-4217 currency backfilled or reconnected before approving spend).
  if (account.currency === undefined) {
    return yield* new AdAccountCurrencyUnknown();
  }

  if (
    (proposal.kind === "resumeCampaign" || proposal.kind === "boostOrganicPost") &&
    proposal.proposedDailyBudgetCents <= 0
  ) {
    return yield* new Forbidden({
      reason:
        "Resuming a campaign or boosting a post requires specifying a positive daily budget so spend caps can be verified.",
    });
  }

  if (
    proposal.kind === "resumeCampaign" &&
    proposal.liveBudget.dailyBudgetCents > proposal.proposedDailyBudgetCents
  ) {
    return yield* new Forbidden({
      reason:
        "This campaign's daily budget is higher than the one in the proposal. Propose it again with the current budget.",
    });
  }

  if (proposal.proposedDailyBudgetCents > account.ceiling.dailyBudgetCapCents) {
    return yield* spendCeilingExceeded(account, proposal.proposedDailyBudgetCents);
  }
});

/** Refuses a new campaign or a budget change past what the owner allows in 24 hours. */
const requireWithinActivityLimits = Effect.fnUntraced(function* (
  account: ConnectedAdAccount,
  proposal: ExistingProposal,
  nowMs: number,
) {
  const { maxCampaignsCreatedPer24h } = account.changeLimits;

  if (
    createsCampaign(proposal.kind) &&
    reachedCampaignCreationLimit(account.campaignsCreatedAtMs, maxCampaignsCreatedPer24h, nowMs)
  ) {
    return yield* new AdCampaignCreationLimitReached({ maxCampaignsCreatedPer24h });
  }

  if (proposal.kind !== "updateBudget") {
    return;
  }

  // Measured from the budget the server read itself, never from what the proposer claims.
  const { budgetRef, dailyBudgetCents } = proposal.liveBudget;
  if (budgetRef === "" || dailyBudgetCents <= 0) {
    return yield* new AdBudgetUnverified();
  }

  yield* requireWithin24hLimit(
    account,
    {
      budgetRef,
      fromDailyBudgetCents: dailyBudgetCents,
      toDailyBudgetCents: proposal.proposedDailyBudgetCents,
    },
    nowMs,
  );
});

/**
 * Atomic cross-aggregate decision approving an `AdChangeProposal` against the authoritative
 * `AdAccount` state (`writesApproved`, owner spend caps, and synced month spend) — callers
 * cannot spoof account status, ceilings, or current month spend.
 */
export class ApproveAdChangeDecision extends Domain.Decision(ApproveAdChange, {
  reads: { account: AdAccount, proposal: AdChangeProposal },
  keyOf: (cmd) => ({ account: cmd.adAccountId, proposal: cmd.proposalId }),
  decide: ({ account, proposal }, cmd, { now }) =>
    Effect.gen(function* () {
      // STRICT HUMAN-ONLY OWNER GATE: API keys, MCP agents, and System workers can NEVER approve ad spend!
      const actor = yield* requireInteractiveHumanOwner(
        cmd.workspaceId,
        "approve an ad change proposal",
      );

      const existingProposal = yield* requireProposal(proposal.state, cmd);

      if (existingProposal.status !== "pendingApproval") {
        return yield* new ProposalNotPending();
      }

      const connectedAccount = yield* requireWritableAccount(account.state, cmd.workspaceId);
      const budgets = committedBudgetsOf(connectedAccount);

      if (cmd.expectedDailyBudgetCents !== existingProposal.proposedDailyBudgetCents) {
        return yield* new AdChangeAmountMismatch({
          proposedDailyBudgetCents: existingProposal.proposedDailyBudgetCents,
        });
      }

      const { liveBudget } = existingProposal;
      const currentDailyBudgetCents = liveBudget.dailyBudgetCents;
      const { commitmentRef, heldDailyBudgetCents, previousTargetDailyBudgetCents } =
        commitmentOfApproval(budgets, existingProposal);
      const committedDailyBudgetCents = totalDailyBudgetWhile(
        budgets,
        commitmentRef,
        heldDailyBudgetCents,
      );

      const makeApprovedEvent = () =>
        proposal.record(
          new AdChangeApproved({
            adAccountId: existingProposal.adAccountId,
            approvedBy: actor.userId,
            approvedWithinCeiling: true,
            ceilingDailyBudgetCapCents: connectedAccount.ceiling.dailyBudgetCapCents,
            ceilingMonthlySpendCents: connectedAccount.ceiling.monthlySpendCeilingCents,
            commitmentRef,
            currentDailyBudgetCents,
            field: existingProposal.field,
            kind: existingProposal.kind,
            network: existingProposal.network,
            ...(existingProposal.kind !== "addNegativeKeyword"
              ? { previousTargetDailyBudgetCents }
              : {}),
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
        return [makeApprovedEvent()];
      }

      // Emergency stop: pausing a runaway campaign must ALWAYS be approvable even when the owner
      // dropped dailyBudgetCapCents to $0 or MTD spend already exceeded the monthly ceiling.
      if (existingProposal.kind === "pauseCampaign") {
        return [
          makeApprovedEvent(),
          account.record(
            new AdAccountCommittedSpendUpdated({
              adAccountId: existingProposal.adAccountId,
              changeId: cmd.proposalId,
              committedDailyBudgetCents,
              targetDailyBudgetCents: heldDailyBudgetCents,
              targetRef: commitmentRef,
              workspaceId: cmd.workspaceId,
            }),
          ),
        ];
      }

      yield* requireAllowedDailyBudget(connectedAccount, existingProposal);
      yield* requireWithinActivityLimits(
        connectedAccount,
        existingProposal,
        DateTime.toEpochMillis(now),
      );

      if (!lowersCountedBudget(existingProposal, previousTargetDailyBudgetCents)) {
        yield* requireMonthlyRoom(connectedAccount, actor, {
          committedDailyBudgetCents,
          proposedDailyBudgetCents: existingProposal.proposedDailyBudgetCents,
        });
      }

      return [
        makeApprovedEvent(),
        account.record(
          new AdAccountCommittedSpendUpdated({
            adAccountId: existingProposal.adAccountId,
            ...(existingProposal.kind === "updateBudget"
              ? {
                  budgetChange: {
                    budgetRef: liveBudget.budgetRef,
                    previousDailyBudgetCents: currentDailyBudgetCents,
                  },
                }
              : {}),
            ...(createsCampaign(existingProposal.kind) ? { campaignCreated: true as const } : {}),
            changeId: cmd.proposalId,
            committedDailyBudgetCents,
            targetDailyBudgetCents: heldDailyBudgetCents,
            targetRef: commitmentRef,
            workspaceId: cmd.workspaceId,
          }),
        ),
      ];
    }),
}) {}

/** Whether a status the ad network reported before a change was a running one. */
const wasRunning = (previousValueSnapshot: string | null): boolean =>
  previousValueSnapshot === "ACTIVE" ||
  previousValueSnapshot === "ENABLED" ||
  previousValueSnapshot === "ENABLE";

/**
 * The daily budget a rollback puts back, or `0` when it only stops or removes something. The executor
 * holds the rollback to it. When Peal doesn't know what the campaign ran on, a budget may only go
 * down, and a campaign that starts again counts as the highest budget the daily cap allows.
 */
const dailyBudgetRestoredBy = (change: ExistingProposal, dailyBudgetCapCents: number): number => {
  const changesBudget = change.kind === "updateBudget";
  if (!changesBudget && !wasRunning(change.previousValueSnapshot)) {
    return 0;
  }

  if (change.liveBudget.dailyBudgetCents > 0) {
    return change.liveBudget.dailyBudgetCents;
  }

  return changesBudget ? change.proposedDailyBudgetCents : dailyBudgetCapCents;
};

/** Refuses a rollback that adds spend past the owner's caps and limits of today. */
const requireRollbackAllowed = Effect.fnUntraced(function* (
  account: ConnectedAdAccount,
  change: DailyBudgetChange & { readonly changedBudget: boolean },
  nowMs: number,
) {
  if (account.currency === undefined) {
    return yield* new AdAccountCurrencyUnknown();
  }

  if (change.toDailyBudgetCents > account.ceiling.dailyBudgetCapCents) {
    return yield* spendCeilingExceeded(account, change.toDailyBudgetCents);
  }

  if (change.changedBudget) {
    yield* requireWithin24hLimit(account, change, nowMs);
  }
});

/**
 * Rolls back a verified change against the authoritative `AdAccount` state. Undoing a change writes
 * to the ad network too, so it needs writes enabled, and one that adds spend again must fit today's
 * caps and 24-hour change limit, whatever they were when the change was approved.
 */
export class RollbackAdChangeDecision extends Domain.Decision(RollbackAdChange, {
  reads: { account: AdAccount, proposal: AdChangeProposal },
  keyOf: (cmd) => ({ account: cmd.adAccountId, proposal: cmd.proposalId }),
  decide: ({ account, proposal }, cmd, { now }) =>
    Effect.gen(function* () {
      const actor = yield* requireInteractiveHumanOwner(cmd.workspaceId, "roll back an ad change");

      const existingProposal = yield* requireProposal(proposal.state, cmd);
      const { previousValueSnapshot } = existingProposal;

      if (existingProposal.status !== "verified" || previousValueSnapshot === null) {
        return yield* new ProposalNotVerified();
      }

      const connectedAccount = yield* requireWritableAccount(account.state, cmd.workspaceId);
      const budgets = committedBudgetsOf(connectedAccount);
      const commitmentRef = commitmentRefOf(existingProposal);
      const budgetRef = budgetRefOf(existingProposal);
      const changedBudget = existingProposal.kind === "updateBudget";
      // What the campaign holds now, not what this change once set: a later one may have lowered or
      // paused it since.
      const dailyBudgetBeforeRollback = dailyBudgetOf(budgets, commitmentRef);
      const budgetSetNow =
        dailyBudgetBeforeRollback > 0
          ? dailyBudgetBeforeRollback
          : existingProposal.proposedDailyBudgetCents;
      const restoredDailyBudgetCents = dailyBudgetRestoredBy(
        existingProposal,
        connectedAccount.ceiling.dailyBudgetCapCents,
      );
      // A campaign that starts again spends again, even if its budget is still counted.
      const addsSpend = changedBudget
        ? restoredDailyBudgetCents > dailyBudgetBeforeRollback
        : restoredDailyBudgetCents > 0;

      // Until the rollback ran, the campaign counts for the higher budget, as for an approval.
      const targetDailyBudgetCents = addsSpend
        ? higherDailyBudget(dailyBudgetBeforeRollback, restoredDailyBudgetCents)
        : dailyBudgetBeforeRollback;
      const committedDailyBudgetCents = totalDailyBudgetWhile(
        budgets,
        commitmentRef,
        targetDailyBudgetCents,
      );

      if (addsSpend) {
        yield* requireRollbackAllowed(
          connectedAccount,
          {
            budgetRef,
            changedBudget,
            fromDailyBudgetCents: budgetSetNow,
            toDailyBudgetCents: restoredDailyBudgetCents,
          },
          DateTime.toEpochMillis(now),
        );
        yield* requireMonthlyRoom(connectedAccount, actor, {
          committedDailyBudgetCents,
          proposedDailyBudgetCents: restoredDailyBudgetCents,
        });
      }

      // A campaign can have been started or stopped since the approval, so what it counted for then
      // doesn't matter. Lowering its budget leaves it on the restored one.
      const dailyBudgetAfterRollback =
        changedBudget || addsSpend
          ? restoredDailyBudgetCents
          : existingProposal.previousTargetDailyBudgetCents;

      return [
        proposal.record(
          new AdChangeRollbackRequested({
            adAccountId: existingProposal.adAccountId,
            commitmentRef,
            ...(addsSpend ? { committedDailyBudgetBeforeCents: dailyBudgetBeforeRollback } : {}),
            ...(changedBudget ? { currentDailyBudgetCents: budgetSetNow } : {}),
            expectedTargetDailyBudgetCents: targetDailyBudgetCents,
            field: existingProposal.field,
            kind: existingProposal.kind,
            maxDailyBudgetCents: restoredDailyBudgetCents,
            network: existingProposal.network,
            ...(existingProposal.previousTargetDailyBudgetCents !== undefined &&
            dailyBudgetAfterRollback !== undefined
              ? { previousTargetDailyBudgetCents: dailyBudgetAfterRollback }
              : {}),
            previousValueSnapshot,
            proposalId: cmd.proposalId,
            requestedBy: actor.userId,
            targetRef: existingProposal.targetRef,
            twoPhase: true,
            workspaceId: cmd.workspaceId,
          }),
        ),
        ...(existingProposal.kind !== "addNegativeKeyword"
          ? [
              account.record(
                new AdAccountCommittedSpendUpdated({
                  adAccountId: existingProposal.adAccountId,
                  ...(changedBudget
                    ? {
                        budgetChange: {
                          budgetRef,
                          previousDailyBudgetCents: budgetSetNow,
                        },
                      }
                    : {}),
                  changeId: rollbackChangeId(cmd.proposalId),
                  committedDailyBudgetCents,
                  targetDailyBudgetCents,
                  targetRef: commitmentRef,
                  workspaceId: cmd.workspaceId,
                }),
              ),
            ]
          : []),
      ];
    }),
}) {}
