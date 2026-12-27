import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { AdAccountId, AdCampaignId, AdChangeProposalId, PostId } from "./Ids.ts";

/** The 4 paid advertising networks supported in Peal: Meta Ads, Google Ads, TikTok Ads, and gated X Ads. */
export const AdNetwork = Schema.Literals(["meta", "google", "tiktok", "x"]).annotate({
  description: "Supported paid advertising network (`meta`, `google`, `tiktok`, or gated `x`).",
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
  "1d_engaged_view_7d_click",
  "7d_click",
  "1d_click",
  "28d_click",
  "30d_click",
  "data_driven",
  "custom",
]).annotate({
  description:
    "Explicit paid-ads attribution window attached to every synced performance row so paid and organic metrics are never conflated (`28d_click` retained for persisted decode compatibility).",
  identifier: "AttributionWindow",
});
export type AttributionWindow = typeof AttributionWindow.Type;

/** Uppercase ISO-4217 three-letter currency code (e.g. `USD`, `EUR`, `JPY`, `KWD`). */
export const Iso4217Currency = Schema.String.check(
  Schema.isPattern(/^[A-Z]{3}$/, {
    description: "Three-letter uppercase ISO-4217 currency code",
  }),
).annotate({
  description: "ISO-4217 3-letter currency code for connected external ad accounts.",
  identifier: "Iso4217Currency",
});
export type Iso4217Currency = typeof Iso4217Currency.Type;

const ZERO_DECIMAL_ISO_CURRENCIES = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "ISK",
  "JPY",
  "KMF",
  "KRW",
  "PYG",
  "RWF",
  "TWD",
  "UGX",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
]);

const META_OFFSET_1_EXTRA_CURRENCIES = new Set(["COP", "CRC", "HUF", "IDR"]);

const THREE_DECIMAL_ISO_CURRENCIES = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);

/**
 * Returns the minor-unit multiplier (`1`, `100`, or `1000`) for an ISO-4217 currency.
 * When `network === "meta"`, applies Meta's documented offset-1 overrides (`COP`, `CRC`, `HUF`, `IDR`)
 * and offset-100 scaling for three-decimal currencies (`BHD`, `IQD`, `JOD`, `KWD`, `LYD`, `OMR`, `TND`).
 */
export const currencyOffset = (
  currency: string,
  network?: "meta" | "google" | "tiktok" | "x",
): 1 | 100 | 1000 => {
  const code = currency.toUpperCase();

  if (THREE_DECIMAL_ISO_CURRENCIES.has(code)) {
    return network === "meta" ? 100 : 1000;
  }

  if (
    ZERO_DECIMAL_ISO_CURRENCIES.has(code) ||
    (network === "meta" && META_OFFSET_1_EXTRA_CURRENCIES.has(code))
  ) {
    return 1;
  }

  return 100;
};

/** Converts canonical minor units to Meta Marketing API integer budget units. */
export const minorUnitsToMetaAmount = (minorUnits: number, currency: string): number => {
  const isoOffset = currencyOffset(currency);
  const metaOffset = currencyOffset(currency, "meta");

  return metaOffset === isoOffset
    ? Math.round(minorUnits)
    : Math.round((minorUnits * metaOffset) / isoOffset);
};

/** Converts Meta Marketing API integer budget units back to canonical ISO-4217 minor units. */
export const metaAmountToMinorUnits = (metaAmount: number, currency: string): number => {
  const isoOffset = currencyOffset(currency);
  const metaOffset = currencyOffset(currency, "meta");

  return metaOffset === isoOffset
    ? Math.round(metaAmount)
    : Math.round((metaAmount * isoOffset) / metaOffset);
};

/** Converts canonical minor units to Google Ads / X Ads micros (`1,000,000` per major unit). */
export const minorUnitsToMicros = (minorUnits: number, currency: string): number =>
  Math.round((minorUnits * 1_000_000) / currencyOffset(currency));

/** Converts Google Ads / X Ads micros to canonical minor units for the given currency. */
export const microsToMinorUnits = (micros: number, currency: string): number =>
  Math.round((micros * currencyOffset(currency)) / 1_000_000);

/** Converts canonical minor units to TikTok Marketing API major-unit decimals (e.g. `5000` USD -> `50`). */
export const minorUnitsToMajorDecimal = (minorUnits: number, currency: string): number =>
  minorUnits / currencyOffset(currency);

/**
 * Converts major-unit decimal amounts (Meta insights spend, Google conversion value, TikTok spend/budget)
 * to canonical ISO-4217 minor units. Always uses the canonical ISO-4217 offset regardless of network.
 */
export const majorDecimalToMinorUnits = (amount: number, currency: string): number =>
  Math.round(amount * currencyOffset(currency));

/**
 * Computes dimensionless ROAS rounded to 4 decimal places without currency scaling.
 * Returns `null` when spend is `<= 0` or conversion value is unavailable.
 */
export const computeRoas = (
  conversionValueMinorUnits: number | null,
  spendMinorUnits: number,
): number | null => {
  if (conversionValueMinorUnits === null || spendMinorUnits <= 0) {
    return null;
  }

  return Math.round((conversionValueMinorUnits / spendMinorUnits) * 10_000) / 10_000;
};

/** Default learning-phase warning budget delta threshold (20%). */
export const DEFAULT_LEARNING_PHASE_WARN_DELTA_PCT = 20;

/** Default hard-block 24h budget delta threshold (50%). */
export const DEFAULT_MAX_24H_BUDGET_DELTA_PCT = 50;

/** Default maximum new campaigns created per 24h per ad account (10). */
export const DEFAULT_MAX_CAMPAIGNS_CREATED_PER_24H = 10;

/** Owner-configured hard spend guardrails enforced before any approved ad mutation runs. */
export const AdSpendCeiling = Schema.Struct({
  currency: Iso4217Currency,
  dailyBudgetCapCents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  monthlySpendCeilingCents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
}).annotate({
  description: "Owner-set hard daily and monthly spend caps on an ad account.",
  identifier: "AdSpendCeiling",
});
export type AdSpendCeiling = typeof AdSpendCeiling.Type;

/** Owner-configured limits on how fast an ad account may change, enforced on every approval. */
export const AdChangeLimits = Schema.Struct({
  learningPhaseWarnDeltaPct: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(100),
  ),
  max24hBudgetDeltaPct: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(500),
  ),
  maxCampaignsCreatedPer24h: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
}).annotate({
  description:
    "How far a budget may move and how many campaigns Peal may create within 24 hours on an ad account.",
  identifier: "AdChangeLimits",
});
export type AdChangeLimits = typeof AdChangeLimits.Type;

export const DEFAULT_AD_CHANGE_LIMITS: AdChangeLimits = {
  learningPhaseWarnDeltaPct: DEFAULT_LEARNING_PHASE_WARN_DELTA_PCT,
  max24hBudgetDeltaPct: DEFAULT_MAX_24H_BUDGET_DELTA_PCT,
  maxCampaignsCreatedPer24h: DEFAULT_MAX_CAMPAIGNS_CREATED_PER_24H,
};

export interface BudgetDeltaEvaluation {
  readonly deltaPct: number;
  readonly exceedsHardCap: boolean;
  readonly triggersLearningPhaseWarning: boolean;
}

/**
 * Evaluates a proposed budget mutation against the split learning-phase warning threshold
 * (default `20%`) and hard-block 24h delta ceiling (default `50%`).
 */
export const evaluateBudgetDeltaPct = (
  {
    currentBudgetMinorUnits,
    proposedBudgetMinorUnits,
  }: {
    readonly currentBudgetMinorUnits: number;
    readonly proposedBudgetMinorUnits: number;
  },
  options?: {
    readonly learningPhaseWarnDeltaPct?: number;
    readonly max24hBudgetDeltaPct?: number;
  },
): BudgetDeltaEvaluation => {
  const warnPct = options?.learningPhaseWarnDeltaPct ?? DEFAULT_LEARNING_PHASE_WARN_DELTA_PCT;
  const maxPct = options?.max24hBudgetDeltaPct ?? DEFAULT_MAX_24H_BUDGET_DELTA_PCT;

  if (currentBudgetMinorUnits <= 0) {
    const deltaPct = proposedBudgetMinorUnits > 0 ? 100 : 0;
    return {
      deltaPct,
      exceedsHardCap: proposedBudgetMinorUnits < 0,
      triggersLearningPhaseWarning: false,
    };
  }

  const deltaPct =
    Math.round(
      (Math.abs(proposedBudgetMinorUnits - currentBudgetMinorUnits) / currentBudgetMinorUnits) *
        10_000,
    ) / 100;

  return {
    deltaPct,
    exceedsHardCap: proposedBudgetMinorUnits < 0 || deltaPct > maxPct,
    triggersLearningPhaseWarning: deltaPct > warnPct,
  };
};

/**
 * Whether going from `baselineMinorUnits` to `proposedMinorUnits` moves a daily budget by more than
 * `maxDeltaPct` percent, up or down. Compared in whole minor units, so nothing is rounded away.
 */
export const exceedsBudgetChangeLimit = ({
  baselineMinorUnits,
  maxDeltaPct,
  proposedMinorUnits,
}: {
  readonly baselineMinorUnits: number;
  readonly maxDeltaPct: number;
  readonly proposedMinorUnits: number;
}): boolean =>
  baselineMinorUnits <= 0 ||
  proposedMinorUnits * 100 > baselineMinorUnits * (100 + maxDeltaPct) ||
  proposedMinorUnits * 100 < baselineMinorUnits * (100 - maxDeltaPct);

/** Formats minor units as a plain amount with its currency code, such as `75.00 USD`. */
export const formatMinorUnits = (minorUnits: number, currency: string): string => {
  const offset = currencyOffset(currency);
  let decimals = 2;
  if (offset === 1) {
    decimals = 0;
  } else if (offset === 1000) {
    decimals = 3;
  }

  return `${minorUnitsToMajorDecimal(minorUnits, currency).toFixed(decimals)} ${currency.toUpperCase()}`;
};

/** Ad mutations allowed through the human-approved Change Sheet. */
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

const formatDailyBudget = (minorUnits: number, currency: string | undefined): string =>
  currency === undefined
    ? `${String(minorUnits)} minor units/day (currency unknown)`
    : `${formatMinorUnits(minorUnits, currency)}/day`;

const describeCurrentBudget = (
  minorUnits: number | undefined,
  currency: string | undefined,
): string => {
  if (minorUnits === undefined) {
    return "Not confirmed yet";
  }

  return minorUnits > 0 ? formatDailyBudget(minorUnits, currency) : "No daily budget";
};

interface AdChangeValues {
  readonly currency: string | undefined;
  readonly currentDailyBudgetCents?: number | undefined;
  readonly kind: AdChangeKind;
  readonly proposedDailyBudgetCents: number;
  readonly proposedValue: string;
}

export interface AdChangeDescription {
  readonly currentValue: string;
  readonly proposedValue: string;
}

const describeAsWritten = (change: AdChangeValues): AdChangeDescription => ({
  currentValue: "None",
  proposedValue: change.proposedValue,
});

const AD_CHANGE_DESCRIPTIONS = {
  addNegativeKeyword: describeAsWritten,
  boostOrganicPost: describeAsWritten,
  createPausedCampaign: describeAsWritten,
  pauseCampaign: () => ({ currentValue: "Active", proposedValue: "Paused" }),
  resumeCampaign: (change) => ({
    currentValue: "Paused",
    proposedValue: `Active, up to ${formatDailyBudget(change.proposedDailyBudgetCents, change.currency)}`,
  }),
  updateBudget: (change) => ({
    currentValue: describeCurrentBudget(change.currentDailyBudgetCents, change.currency),
    proposedValue: formatDailyBudget(change.proposedDailyBudgetCents, change.currency),
  }),
} satisfies Record<AdChangeKind, (change: AdChangeValues) => AdChangeDescription>;

/**
 * What a Change Sheet does, written from the values that run instead of the proposer's text.
 * `proposedValue` stays as sent only where it is itself what runs: a new campaign's name or a
 * negative keyword.
 */
export const describeAdChange = (change: AdChangeValues): AdChangeDescription =>
  AD_CHANGE_DESCRIPTIONS[change.kind](change);

/** What each kind of ad change does, in the words people read before they approve it. */
export const AD_CHANGE_LABELS: Readonly<Record<AdChangeKind, string>> = {
  addNegativeKeyword: "Add a negative keyword",
  boostOrganicPost: "Boost a post",
  createPausedCampaign: "Create a paused campaign",
  pauseCampaign: "Pause a campaign",
  resumeCampaign: "Resume a campaign",
  updateBudget: "Change a daily budget",
};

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
  currency: Iso4217Currency,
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

const LONGEST_MONTH_DAYS = 31;

/**
 * Whether spending this much a day passes the owner's monthly ceiling, in this month or in a later
 * one. Daily budgets keep running when the month ends, so the ceiling has to hold for a whole month
 * of them too, however few days this one has left.
 */
export const passesMonthlyCeiling = (month: {
  readonly dailyBudgetCents: number;
  readonly monthlySpendCeilingCents: number;
  readonly remainingDays: number;
  readonly spentCents: number;
}): boolean =>
  Math.max(
    month.spentCents + month.dailyBudgetCents * month.remainingDays,
    month.dailyBudgetCents * LONGEST_MONTH_DAYS,
  ) > month.monthlySpendCeilingCents;

/**
 * Pure guardrail check verifying that a proposed daily budget and cumulative projected
 * monthly spend stay strictly within the owner's configured spend ceilings.
 */
export const exceedsSpendCeiling = (
  ceiling: AdSpendCeiling,
  {
    committedDailyBudgetCents = 0,
    currentMonthSpendCents,
    proposedDailyBudgetCents,
    remainingDaysInMonth,
  }: {
    readonly committedDailyBudgetCents?: number;
    readonly currentMonthSpendCents: number;
    readonly proposedDailyBudgetCents: number;
    readonly remainingDaysInMonth: number;
  },
): boolean => {
  if (
    !Number.isFinite(ceiling.dailyBudgetCapCents) ||
    !Number.isFinite(ceiling.monthlySpendCeilingCents) ||
    !Number.isFinite(proposedDailyBudgetCents) ||
    !Number.isFinite(currentMonthSpendCents) ||
    !Number.isFinite(remainingDaysInMonth) ||
    !Number.isFinite(committedDailyBudgetCents) ||
    ceiling.dailyBudgetCapCents < 0 ||
    ceiling.monthlySpendCeilingCents < 0 ||
    proposedDailyBudgetCents < 0 ||
    currentMonthSpendCents < 0 ||
    remainingDaysInMonth < 1 ||
    committedDailyBudgetCents < 0
  ) {
    return true;
  }

  if (proposedDailyBudgetCents > ceiling.dailyBudgetCapCents) {
    return true;
  }

  return passesMonthlyCeiling({
    dailyBudgetCents: committedDailyBudgetCents + proposedDailyBudgetCents,
    monthlySpendCeilingCents: ceiling.monthlySpendCeilingCents,
    remainingDays: remainingDaysInMonth,
    spentCents: currentMonthSpendCents,
  });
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
