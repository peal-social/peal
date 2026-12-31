import * as Domain from "@alchemy.run/domain";
import {
  AdBudgetLevel,
  AdChangeKind,
  AdChangeStatus,
  AdNetwork,
  AdProposalActorKind,
  decodeMetaBoostSpec,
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
import * as Option from "effect/Option";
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
  exceedsDailyCap,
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

/** An owner can only say how a change ended while Peal doesn't know. */
export class AdChangeOutcomeKnown extends Domain.Rejection("AdChangeOutcomeKnown") {}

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
  network: AdNetwork,
  proposalId: AdChangeProposalId,
  ...ProposerIdentity,
  proposedByKind: AdProposalActorKind,
  proposedDailyBudgetCents: AdCents,
  proposedValue: Schema.String,
  rationale: Schema.NonEmptyString,
  specJson: Schema.optionalKey(Schema.String),
  targetRef: Schema.NonEmptyString,
  workspaceId: WorkspaceId,
}) {}

/** What the ad network answered when Peal read the campaign a proposal is about. */
const CurrentBudgetFields = {
  budgetLevel: Schema.optionalKey(AdBudgetLevel),
  /** The network's own id for the budget. Two campaigns can share one. */
  budgetRef: Schema.NonEmptyString,
  campaignActive: Schema.Boolean,
  /** Canonical campaign reference matching `fetchRunningBudgets` when the proposal used a shorthand ID. */
  canonicalTargetRef: Schema.optionalKey(Schema.NonEmptyString),
  /** `0` when the campaign has no daily budget of its own. */
  currentDailyBudgetCents: AdCents,
  /** What the ad network calls the campaign. */
  targetName: Schema.optionalKey(Schema.String),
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
  specJson: Schema.optionalKey(Schema.String),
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
  /** Set when the ad network may have made the change anyway. */
  mayHaveRun: Schema.optionalKey(Schema.Literal(true)),
  network: Schema.optionalKey(AdNetwork),
  previousTargetDailyBudgetCents: Schema.optionalKey(AdCents),
  proposalId: AdChangeProposalId,
  targetRef: Schema.optionalKey(Schema.NonEmptyString),
  workspaceId: WorkspaceId,
}) {}

/** What an owner found in the ad network's own ads manager. */
const AdChangeOutcome = Schema.Literals(["applied", "notApplied"]).annotate({
  description:
    "`applied` when the ad network's own ads manager shows the change, `notApplied` when it doesn't.",
});

export class AdChangeOutcomeResolved extends Domain.Event("AdChangeOutcomeResolved", {
  adAccountId: AdAccountId,
  commitmentRef: Schema.NonEmptyString,
  network: AdNetwork,
  outcome: AdChangeOutcome,
  proposalId: AdChangeProposalId,
  resolvedBy: UserId,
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
  /** What the ad network reported after the rollback. */
  liveVerifiedValue: Schema.optionalKey(Schema.String),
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

/** Checked when it is proposed, so an owner never approves details the ad network can't get. */
const AdChangeSpecInput = AdChangeTextInput.check(
  Schema.makeFilter((specJson: string) => Option.isSome(decodeMetaBoostSpec(specJson)), {
    expected: "a MetaBoostSpec as JSON",
  }),
).annotate({
  description:
    "For `boostOrganicPost` on Meta: a `MetaBoostSpec` as JSON, with the post, audience, schedule and EU transparency details. Without it, a boost reaches adults in the United States until it is paused.",
});

export class ProposeAdChange extends Domain.Command("ProposeAdChange", {
  events: [AdChangeProposed],
  input: {
    adAccountId: AdAccountId,
    campaignId: NullableAdCampaignId,
    currentValue: AdChangeTextInput,
    estimatedDailySpendDeltaCents: Schema.Int.annotate({
      description:
        "Only kept with the proposal. Peal works out the daily spend delta an owner sees from the live budget.",
    }),
    field: AdChangeTextInput.check(Schema.isMinLength(1)),
    kind: AdChangeKind,
    linkedPostId: NullablePostId,
    network: AdNetwork,
    proposalId: AdChangeProposalId,
    proposedDailyBudgetCents: AdCents,
    proposedValue: AdChangeTextInput,
    rationale: AdChangeTextInput.check(Schema.isMinLength(1)),
    specJson: Schema.optionalKey(AdChangeSpecInput),
    targetRef: AdChangeTextInput.check(Schema.isMinLength(1)),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, ProposalAlreadyExists, WorkspaceListFull],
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

/** An owner says how a change ended that the ad network gave no clear answer to. */
export class ResolveAdChangeOutcome extends Domain.Command("ResolveAdChangeOutcome", {
  events: [AdChangeOutcomeResolved],
  input: {
    outcome: AdChangeOutcome,
    proposalId: AdChangeProposalId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, ProposalNotFound, AdChangeOutcomeKnown],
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
    liveVerifiedValue: Schema.optionalKey(Schema.String),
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
    failureReason: Schema.optionalKey(Schema.NullOr(Schema.String)),
    field: Schema.NonEmptyString,
    kind: AdChangeKind,
    lastRollbackError: Schema.optionalKey(Schema.NullOr(Schema.String)),
    linkedPostId: NullablePostId,
    liveBudget: LiveBudget.pipe(Schema.withDecodingDefaultKey(Effect.succeed(UNREAD_BUDGET))),
    liveVerifiedValue: Schema.NullOr(Schema.String),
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
    specJson: Schema.optionalKey(Schema.String),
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
export const budgetRefOf = (budgetRef: string, targetRef: string): string => budgetRef || targetRef;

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
    ResolveAdChangeOutcome,
  ],
  decide: {
    MarkAdChangeFailed: Effect.fn(function* (state, command) {
      yield* requireSystem("mark an ad change failed");

      if (state._tag !== "Existing" || state.workspaceId !== command.workspaceId) {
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
          errorMessage: command.errorMessage,
          expectedTargetDailyBudgetCents,
          kind: state.kind,
          ...(command.mayHaveRun === true ? { mayHaveRun: true as const } : {}),
          network: state.network,
          ...(state.previousTargetDailyBudgetCents !== undefined
            ? {
                // Until a sync tells which one runs, the campaign counts for the higher budget. A
                // new campaign starts paused, so it spends nothing either way.
                previousTargetDailyBudgetCents:
                  command.mayHaveRun === true && !createsCampaign(state.kind)
                    ? Math.max(state.previousTargetDailyBudgetCents, expectedTargetDailyBudgetCents)
                    : state.previousTargetDailyBudgetCents,
              }
            : {}),
          proposalId: command.proposalId,
          targetRef: state.targetRef,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    MarkAdChangeRollbackFailed: Effect.fn(function* (state, command) {
      yield* requireSystem("mark an ad change rollback failed");

      if (state._tag !== "Existing" || state.workspaceId !== command.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "executing" || !state.rollbackInFlight) {
        return [];
      }

      return [
        new AdChangeRollbackFailed({
          adAccountId: state.adAccountId,
          errorMessage: command.errorMessage,
          network: state.network,
          proposalId: command.proposalId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    MarkAdChangeRolledBack: Effect.fn(function* (state, command) {
      yield* requireSystem("mark an ad change rolled back");

      if (state._tag !== "Existing" || state.workspaceId !== command.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "executing" || !state.rollbackInFlight) {
        return [];
      }

      return [
        new AdChangeRolledBack({
          adAccountId: state.adAccountId,
          ...(command.liveVerifiedValue !== undefined
            ? { liveVerifiedValue: command.liveVerifiedValue }
            : {}),
          network: state.network,
          proposalId: command.proposalId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    MarkAdChangeVerified: Effect.fn(function* (state, command) {
      yield* requireSystem("mark an ad change verified");

      if (state._tag !== "Existing" || state.workspaceId !== command.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "approved") {
        return [];
      }

      return [
        new AdChangeVerified({
          adAccountId: state.adAccountId,
          liveVerifiedValue: command.liveVerifiedValue,
          network: state.network,
          previousValueSnapshot: command.previousValueSnapshot,
          proposalId: command.proposalId,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    ProposeAdChange: Effect.fn(function* (state, command) {
      const actor = yield* requireWorkspaceAccess(
        command.workspaceId,
        "ads:propose",
        "ads:propose",
      );

      if (state._tag !== "Absent") {
        return yield* new ProposalAlreadyExists();
      }

      const cmdFields: { readonly [K in keyof ProposeAdChange]: ProposeAdChange[K] } = command;

      return [
        new AdChangeProposed({
          ...cmdFields,
          _tag: "AdChangeProposed",
          ...proposerOf(actor),
        }),
      ];
    }),
    RecordAdChangeCurrentBudget: Effect.fn(function* (state, command) {
      yield* requireSystem("record an ad campaign's current budget");

      if (state._tag !== "Existing" || state.workspaceId !== command.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "pendingApproval" || state.liveBudget.budgetRef !== "") {
        return [];
      }

      return [
        new AdChangeCurrentBudgetRead({
          ...(command.budgetLevel !== undefined ? { budgetLevel: command.budgetLevel } : {}),
          budgetRef: command.budgetRef,
          campaignActive: command.campaignActive,
          ...(command.canonicalTargetRef !== undefined
            ? { canonicalTargetRef: command.canonicalTargetRef }
            : {}),
          currentDailyBudgetCents: command.currentDailyBudgetCents,
          proposalId: command.proposalId,
          ...(command.targetName !== undefined ? { targetName: command.targetName } : {}),
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    RejectAdChange: Effect.fn(function* (state, command) {
      const actor = yield* requireHumanOwner(command.workspaceId, "reject an ad change proposal");

      if (state._tag !== "Existing" || state.workspaceId !== command.workspaceId) {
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
          proposalId: command.proposalId,
          reason: command.reason,
          rejectedBy,
          workspaceId: command.workspaceId,
        }),
      ];
    }),
    ResolveAdChangeOutcome: Effect.fn(function* (state, command) {
      const actor = yield* requireInteractiveHumanOwner(
        command.workspaceId,
        "resolve an ad change outcome",
      );

      if (state._tag !== "Existing" || state.workspaceId !== command.workspaceId) {
        return yield* new ProposalNotFound();
      }

      if (state.status !== "outcomeUnknown") {
        return yield* new AdChangeOutcomeKnown();
      }

      return [
        new AdChangeOutcomeResolved({
          adAccountId: state.adAccountId,
          commitmentRef: commitmentRefOf(state),
          network: state.network,
          outcome: command.outcome,
          proposalId: command.proposalId,
          resolvedBy: actor.userId,
          workspaceId: command.workspaceId,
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
            failureReason: null,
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
            targetRef: event.canonicalTargetRef ?? state.targetRef,
          }
        : state,
    AdChangeExecutionFailed: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            failureReason: event.errorMessage,
            status: event.mayHaveRun === true ? ("outcomeUnknown" as const) : ("failed" as const),
          }
        : state,
    AdChangeOutcomeResolved: (state, event) => {
      if (state._tag !== "Existing") {
        return state;
      }

      return event.outcome === "applied"
        ? { ...state, failureReason: null, status: "verified" as const }
        : { ...state, status: "failed" as const };
    },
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
    AdChangeRollbackFailed: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            lastRollbackError: event.errorMessage,
            rollbackInFlight: false,
            status: "verified" as const,
          }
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
    AdChangeRolledBack: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            lastRollbackError: null,
            liveVerifiedValue: event.liveVerifiedValue ?? state.liveVerifiedValue,
            rollbackInFlight: false,
            status: "rolledBack" as const,
          }
        : state,
    AdChangeVerified: (state, event) =>
      state._tag === "Existing"
        ? {
            ...state,
            failureReason: null,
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
        state.status !== "outcomeUnknown" &&
        state.status !== "verified") ||
      (state.approvedBy !== null &&
        (state.emergencyCapExempt ||
          state.proposedDailyBudgetCents <= state.approvedDailyCapCents)),
  },
  keyOf: (command) => command.proposalId,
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
  command: { readonly adAccountId: AdAccountId; readonly workspaceId: WorkspaceId },
) {
  if (
    proposal._tag !== "Existing" ||
    proposal.workspaceId !== command.workspaceId ||
    proposal.adAccountId !== command.adAccountId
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

  if (
    exceeds24hBudgetChange(account.recentBudgetChanges, { change, max24hBudgetDeltaPct, nowMs })
  ) {
    return yield* new AdBudgetChangeLimitExceeded({
      baselineDailyBudgetCents: budgetBaselineOver24h(account.recentBudgetChanges, {
        change,
        max24hBudgetDeltaPct,
        nowMs,
      }),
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

  if (exceedsDailyCap(proposal.proposedDailyBudgetCents, account.ceiling)) {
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
    reachedCampaignCreationLimit(account.campaignsCreatedAtMs, { maxCampaignsCreatedPer24h, nowMs })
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
  keyOf: (command) => ({ account: command.adAccountId, proposal: command.proposalId }),
  decide: ({ account, proposal }, command, { now }) =>
    Effect.gen(function* () {
      // STRICT HUMAN-ONLY OWNER GATE: API keys, MCP agents, and System workers can NEVER approve ad spend!
      const actor = yield* requireInteractiveHumanOwner(
        command.workspaceId,
        "approve an ad change proposal",
      );

      const existingProposal = yield* requireProposal(proposal.state, command);

      if (existingProposal.status !== "pendingApproval") {
        return yield* new ProposalNotPending();
      }

      const connectedAccount = yield* requireWritableAccount(account.state, command.workspaceId);
      const budgets = committedBudgetsOf(connectedAccount);

      if (command.expectedDailyBudgetCents !== existingProposal.proposedDailyBudgetCents) {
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
            proposalId: command.proposalId,
            proposedDailyBudgetCents: existingProposal.proposedDailyBudgetCents,
            proposedValue: existingProposal.proposedValue,
            ...(existingProposal.specJson !== undefined
              ? { specJson: existingProposal.specJson }
              : {}),
            targetRef: existingProposal.targetRef,
            workspaceId: command.workspaceId,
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
              changeId: command.proposalId,
              committedDailyBudgetCents,
              targetDailyBudgetCents: heldDailyBudgetCents,
              targetRef: commitmentRef,
              workspaceId: command.workspaceId,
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
            changeId: command.proposalId,
            committedDailyBudgetCents,
            targetDailyBudgetCents: heldDailyBudgetCents,
            targetRef: commitmentRef,
            workspaceId: command.workspaceId,
          }),
        ),
      ];
    }),
}) {}

/** Whether a status the ad network reported before a change was a running one. */
export const wasRunning = (previousValueSnapshot: string | null): boolean =>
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

/** What the campaign's budget is set to before a rollback, as far as the account knows. */
export const dailyBudgetSetNow = (
  countedDailyBudgetCents: number,
  proposedDailyBudgetCents: number,
): number => (countedDailyBudgetCents > 0 ? countedDailyBudgetCents : proposedDailyBudgetCents);

/** Refuses a rollback that adds spend past the owner's caps and limits of today. */
const requireRollbackAllowed = Effect.fnUntraced(function* (
  account: ConnectedAdAccount,
  change: DailyBudgetChange & { readonly changedBudget: boolean },
  nowMs: number,
) {
  if (account.currency === undefined) {
    return yield* new AdAccountCurrencyUnknown();
  }

  if (exceedsDailyCap(change.toDailyBudgetCents, account.ceiling)) {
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
  keyOf: (command) => ({ account: command.adAccountId, proposal: command.proposalId }),
  decide: ({ account, proposal }, command, { now }) =>
    Effect.gen(function* () {
      const actor = yield* requireInteractiveHumanOwner(
        command.workspaceId,
        "roll back an ad change",
      );

      const existingProposal = yield* requireProposal(proposal.state, command);
      const { previousValueSnapshot } = existingProposal;

      if (existingProposal.status !== "verified" || previousValueSnapshot === null) {
        return yield* new ProposalNotVerified();
      }

      const connectedAccount = yield* requireWritableAccount(account.state, command.workspaceId);
      const budgets = committedBudgetsOf(connectedAccount);
      const { targetRef } = existingProposal;
      // The proof of this decision settles every field of what it doesn't look inside.
      const commitmentRef = commitmentRefOf({
        commitmentRef: existingProposal.commitmentRef,
        kind: existingProposal.kind,
        previousValueSnapshot,
        targetRef,
      });
      const budgetRef = budgetRefOf(existingProposal.liveBudget.budgetRef, targetRef);
      const changedBudget = existingProposal.kind === "updateBudget";
      // What the campaign holds now, not what this change once set: a later one may have lowered or
      // paused it since.
      const dailyBudgetBeforeRollback = dailyBudgetOf(budgets, commitmentRef);
      const budgetSetNow = dailyBudgetSetNow(
        dailyBudgetBeforeRollback,
        existingProposal.proposedDailyBudgetCents,
      );
      const restoredDailyBudgetCents = dailyBudgetRestoredBy(
        existingProposal,
        connectedAccount.ceiling.dailyBudgetCapCents,
      );
      // A campaign that starts again spends again, even if its budget is still counted.
      const addsSpend = changedBudget
        ? restoredDailyBudgetCents > dailyBudgetBeforeRollback
        : restoredDailyBudgetCents > 0;

      // Until the rollback ran, the campaign counts for the higher budget, as for an approval.
      const targetDailyBudgetCents = higherDailyBudget(
        dailyBudgetBeforeRollback,
        restoredDailyBudgetCents,
      );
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
            proposalId: command.proposalId,
            requestedBy: actor.userId,
            targetRef: existingProposal.targetRef,
            twoPhase: true,
            workspaceId: command.workspaceId,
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
                  changeId: rollbackChangeId(command.proposalId),
                  committedDailyBudgetCents,
                  targetDailyBudgetCents,
                  targetRef: commitmentRef,
                  workspaceId: command.workspaceId,
                }),
              ),
            ]
          : []),
      ];
    }),
}) {}
