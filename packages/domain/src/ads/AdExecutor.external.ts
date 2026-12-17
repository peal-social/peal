import * as Domain from "@alchemy.run/domain";
import { AdChangeKind, AdNetwork } from "@peal/shared/Ads";
import { AdAccountId, AdChangeProposalId, WorkspaceId } from "@peal/shared/Ids";
import * as Schema from "effect/Schema";

export class AdExecutionError extends Schema.TaggedError<
  AdExecutionError,
  { readonly brand: unique symbol }
>()("AdExecutionError", { reason: Schema.String }) {}

/** External Meta & Google Ads mutation executor with live post-write verification and 1-click rollback. */
export class AdExecutor extends Domain.ExternalSystem("AdExecutor", {
  applyAndVerify: {
    args: {
      adAccountId: AdAccountId,
      field: Schema.NonEmptyString,
      kind: AdChangeKind,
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
  rollbackChange: {
    args: {
      adAccountId: AdAccountId,
      field: Schema.NonEmptyString,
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
