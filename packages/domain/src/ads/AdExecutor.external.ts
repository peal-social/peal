import * as Domain from "@alchemy.run/domain";
import { AdChangeKind, AdNetwork, MetaAdComplianceFields } from "@peal/shared/Ads";
import { AdAccountId, AdChangeProposalId, WorkspaceId } from "@peal/shared/Ids";
import * as Schema from "effect/Schema";

export class AdExecutionError extends Schema.TaggedError<
  AdExecutionError,
  { readonly brand: unique symbol }
>()("AdExecutionError", {
  /** Set only when it is certain that the ad network was left as it was. */
  nothingWritten: Schema.optionalKey(Schema.Literal(true)),
  reason: Schema.String,
}) {}

/** External Meta & Google Ads mutation executor with live post-write verification and 1-click rollback. */
export class AdExecutor extends Domain.ExternalSystem("AdExecutor", {
  applyAndVerify: {
    args: {
      adAccountId: AdAccountId,
      /** The live daily budget the owner approved the change from. Refuse to write if it moved. */
      currentDailyBudgetCents: Schema.optionalKey(Schema.Int),
      field: Schema.NonEmptyString,
      kind: AdChangeKind,
      /** Set when an earlier run may have made this change already, so the live state may be its own. */
      mayHaveRunBefore: Schema.optionalKey(Schema.Literal(true)),
      ...MetaAdComplianceFields,
      network: AdNetwork,
      proposalId: AdChangeProposalId,
      proposedDailyBudgetCents: Schema.Int,
      proposedValue: Schema.String,
      targetRef: Schema.NonEmptyString,
      workspaceId: WorkspaceId,
    },
    error: AdExecutionError,
    success: {
      liveVerifiedValue: Schema.String,
      previousValueSnapshot: Schema.String,
    },
  },
  /** Reads the campaign a proposal is about, so the owner decides on its real budget. */
  readCampaignBudget: {
    args: {
      adAccountId: AdAccountId,
      network: AdNetwork,
      proposalId: AdChangeProposalId,
      targetRef: Schema.NonEmptyString,
      workspaceId: WorkspaceId,
    },
    error: AdExecutionError,
    success: {
      active: Schema.Boolean,
      budgetRef: Schema.NonEmptyString,
      dailyBudgetCents: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    },
  },
  rollbackChange: {
    args: {
      adAccountId: AdAccountId,
      field: Schema.NonEmptyString,
      /** Refuse to leave the campaign running on a higher daily budget than this. */
      maxDailyBudgetCents: Schema.optionalKey(Schema.Int),
      network: AdNetwork,
      previousValueSnapshot: Schema.String,
      proposalId: AdChangeProposalId,
      targetRef: Schema.NonEmptyString,
      workspaceId: WorkspaceId,
    },
    error: AdExecutionError,
    success: { reverted: Schema.Boolean },
  },
}) {}
