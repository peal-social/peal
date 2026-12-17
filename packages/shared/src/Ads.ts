import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { AdAccountId, AdCampaignId, AdChangeProposalId, PostId } from "./Ids.ts";

/** The 2 paid advertising networks supported in Peal V1: Meta Ads and Google Ads. */
export const AdNetwork = Schema.Literals(["meta", "google"]).annotate({
  description: "Supported paid advertising network (`meta` or `google`).",
  identifier: "AdNetwork",
});
export type AdNetwork = typeof AdNetwork.Type;

/**
 * Safety state of a connected ad account.
 * New accounts ALWAYS start in `connectedReadOnly` until an owner explicitly
 * enables human-approved writes and sets hard spend ceilings.
 */
export const AdAccountStatus = Schema.Literals([
  "connectedReadOnly",
  "writesApproved",
  "paused",
  "disconnected",
]).annotate({
  description: "Operational and write-approval state of a connected ad account.",
  identifier: "AdAccountStatus",
});
export type AdAccountStatus = typeof AdAccountStatus.Type;

/** Explicit attribution window metadata kept alongside every synced paid metric. */
export const AttributionWindow = Schema.Literals([
  "1d_view_7d_click",
  "7d_click",
  "28d_click",
  "30d_click",
  "custom",
]).annotate({
  description:
    "Explicit paid-ads attribution window attached to every synced performance row so paid and organic metrics are never conflated.",
  identifier: "AttributionWindow",
});
export type AttributionWindow = typeof AttributionWindow.Type;

/** Owner-configured hard spend guardrails enforced before any approved ad mutation runs. */
export const AdSpendCeiling = Schema.Struct({
  currency: Schema.Literal("USD"),
  dailyBudgetCapCents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  monthlySpendCeilingCents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
}).annotate({
  description: "Owner-set hard daily and monthly USD spend caps on an ad account.",
  identifier: "AdSpendCeiling",
});
export type AdSpendCeiling = typeof AdSpendCeiling.Type;

/** Ad mutations allowed through the human-approved Change Sheet in V1. */
export const AdChangeKind = Schema.Literals([
  "pauseCampaign",
  "resumeCampaign",
  "updateBudget",
  "createPausedCampaign",
  "boostOrganicPost",
  "addNegativeKeyword",
]).annotate({
  description: "Type of ad change proposed in the human-approved Change Sheet.",
  identifier: "AdChangeKind",
});
export type AdChangeKind = typeof AdChangeKind.Type;

export const AdChangeStatus = Schema.Literals([
  "pendingApproval",
  "approved",
  "executing",
  "verified",
  "failed",
  "rejected",
  "rolledBack",
]).annotate({
  description: "Lifecycle state of a Change Sheet proposal.",
  identifier: "AdChangeStatus",
});
export type AdChangeStatus = typeof AdChangeStatus.Type;

export const AdProposalActorKind = Schema.Literals(["member", "agent"]).annotate({
  description: "Whether a human team member or an AI/MCP agent proposed the ad change.",
  identifier: "AdProposalActorKind",
});
export type AdProposalActorKind = typeof AdProposalActorKind.Type;

/** Summary of a Change Sheet proposal shown for 1-click owner approval and rollback. */
export const AdChangeProposalSummary = Schema.Struct({
  adAccountId: AdAccountId,
  campaignId: Schema.NullOr(AdCampaignId),
  currentValue: Schema.String,
  estimatedDailySpendDeltaCents: Schema.Int,
  field: Schema.String,
  id: AdChangeProposalId,
  kind: AdChangeKind,
  linkedPostId: Schema.NullOr(PostId),
  network: AdNetwork,
  proposedByKind: AdProposalActorKind,
  proposedDailyBudgetCents: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  proposedValue: Schema.String,
  rationale: Schema.NonEmptyString.check(Schema.isMaxLength(2000)),
  status: AdChangeStatus,
  targetRef: Schema.NonEmptyString.check(Schema.isMaxLength(256)),
}).annotate({
  description: "Structured diff and rationale for a human-approved ad change proposal.",
  identifier: "AdChangeProposalSummary",
});
export type AdChangeProposalSummary = typeof AdChangeProposalSummary.Type;

/** Paid campaign performance row kept strictly separate from organic social metrics. */
export const AdPerformanceRow = Schema.Struct({
  adAccountId: AdAccountId,
  attributionWindow: AttributionWindow,
  campaignId: AdCampaignId,
  clicks: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  conversionAction: Schema.NonEmptyString,
  conversions: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  currency: Schema.Literal("USD"),
  impressions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  linkedPostId: Schema.NullOr(PostId),
  network: AdNetwork,
  spendCents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
}).annotate({
  description:
    "Synced paid ad campaign metrics with explicit attribution window and conversion action metadata.",
  identifier: "AdPerformanceRow",
});
export type AdPerformanceRow = typeof AdPerformanceRow.Type;

/**
 * Pure guardrail check verifying that a proposed daily budget and cumulative projected
 * monthly spend stay strictly within the owner's configured spend ceilings.
 */
export const exceedsSpendCeiling = (
  ceiling: AdSpendCeiling,
  proposedDailyBudgetCents: number,
  currentMonthSpendCents: number,
  remainingDaysInMonth: number,
  committedDailyBudgetCents = 0,
): boolean => {
  if (proposedDailyBudgetCents < 0 || remainingDaysInMonth < 0 || committedDailyBudgetCents < 0) {
    return true;
  }

  if (proposedDailyBudgetCents > ceiling.dailyBudgetCapCents) {
    return true;
  }

  const projectedMonthSpendCents =
    currentMonthSpendCents +
    (committedDailyBudgetCents + proposedDailyBudgetCents) * remainingDaysInMonth;

  return projectedMonthSpendCents > ceiling.monthlySpendCeilingCents;
};

/**
 * Computes the inclusive remaining UTC days in the current calendar month (1..31)
 * on the server so clients cannot spoof `remainingDaysInMonth: 1` to bypass spend caps.
 */
export const remainingDaysInUtcMonth = (now: DateTime.Utc): number => {
  const parts = DateTime.toPartsUtc(now);
  const year = parts.year;
  const month = parts.month;
  let totalDays = 31;

  if (month === 2) {
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    totalDays = isLeap ? 29 : 28;
  } else if (month === 4 || month === 6 || month === 9 || month === 11) {
    totalDays = 30;
  }

  return Math.max(1, totalDays - parts.day + 1);
};
