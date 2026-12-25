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

const ISO_ALPHA2_RE = /^[A-Z]{2}$/u;

/** Uppercase ISO 3166-1 alpha-2 country code (e.g. `US`, `FR`, `DE`). */
export const Iso3166Alpha2Country = Schema.String.check(
  Schema.isPattern(/^[A-Z]{2}$/, {
    description: "Two-letter uppercase ISO 3166-1 alpha-2 country code",
  }),
).annotate({
  description: "Two-letter uppercase ISO 3166-1 alpha-2 country code.",
  identifier: "Iso3166Alpha2Country",
});
export type Iso3166Alpha2Country = typeof Iso3166Alpha2Country.Type;

/**
 * Valid Meta Graph API v27+ Special Ad Categories (`FINANCIAL_PRODUCTS_SERVICES` replaced legacy `CREDIT`).
 */
export const META_SPECIAL_AD_CATEGORIES = [
  "HOUSING",
  "EMPLOYMENT",
  "FINANCIAL_PRODUCTS_SERVICES",
  "ISSUES_ELECTIONS_POLITICS",
] as const;

const META_SPECIAL_AD_CATEGORY_SET: ReadonlySet<string> = new Set(META_SPECIAL_AD_CATEGORIES);

/** Normalizes a Meta Special Ad Category string (mapping legacy `CREDIT` to `FINANCIAL_PRODUCTS_SERVICES`). */
export const normalizeMetaSpecialAdCategory = (category: string): string =>
  category.trim().toUpperCase() === "CREDIT"
    ? "FINANCIAL_PRODUCTS_SERVICES"
    : category.trim().toUpperCase();

/** Meta Ads Special Ad Category declaration (`NONE` maps to `[]` when sent to Meta Graph API). */
export const MetaSpecialAdCategory = Schema.Literals([
  "HOUSING",
  "EMPLOYMENT",
  "FINANCIAL_PRODUCTS_SERVICES",
  "ISSUES_ELECTIONS_POLITICS",
  "NONE",
]).annotate({
  description:
    "Meta Ads Special Ad Category (`HOUSING`, `EMPLOYMENT`, `FINANCIAL_PRODUCTS_SERVICES`, `ISSUES_ELECTIONS_POLITICS`, or `NONE`).",
  identifier: "MetaSpecialAdCategory",
});
export type MetaSpecialAdCategory = typeof MetaSpecialAdCategory.Type;

/** Trimmed non-empty legal name used for Meta EU Digital Services Act (DSA) beneficiary or payor declarations. */
export const MetaDsaPartyName = Schema.String.check(
  Schema.isTrimmed(),
  Schema.isMinLength(1),
  Schema.isMaxLength(300),
).annotate({
  description:
    "Trimmed non-empty EU Digital Services Act (DSA) beneficiary or payor name (1-300 characters).",
  identifier: "MetaDsaPartyName",
});
export type MetaDsaPartyName = typeof MetaDsaPartyName.Type;

/**
 * EU member states, EEA states, and EU/associated territories subject to Meta Marketing API's
 * EU Digital Services Act (Regulation (EU) 2022/2065, Art. 26) `dsa_beneficiary` and `dsa_payor` requirements.
 */
export const META_EU_DSA_COUNTRY_CODES = [
  // 27 EU member states
  "AT",
  "BE",
  "BG",
  "HR",
  "CY",
  "CZ",
  "DK",
  "EE",
  "FI",
  "FR",
  "DE",
  "GR",
  "HU",
  "IE",
  "IT",
  "LV",
  "LT",
  "LU",
  "MT",
  "NL",
  "PL",
  "PT",
  "RO",
  "SK",
  "SI",
  "ES",
  "SE",
  // 3 EEA EFTA states
  "IS",
  "LI",
  "NO",
  // EU outermost regions and associated territories covered by Meta's EU DSA validation
  "AD",
  "AW",
  "AX",
  "BL",
  "BQ",
  "CW",
  "FO",
  "GF",
  "GL",
  "GP",
  "MC",
  "MF",
  "MQ",
  "NC",
  "PF",
  "PM",
  "RE",
  "SM",
  "SX",
  "VA",
  "WF",
  "YT",
] as const;

export const META_EU_DSA_COUNTRIES: ReadonlySet<string> = new Set(META_EU_DSA_COUNTRY_CODES);

/** Returns `true` when any targeted ISO country code falls under Meta's EU DSA disclosure requirement. */
export const requiresMetaEuDsa = (targetCountries: readonly string[] | undefined): boolean =>
  (targetCountries ?? []).some((code) => META_EU_DSA_COUNTRIES.has(code.trim().toUpperCase()));

/** Strictly optional Meta Special Ad Category and EU DSA compliance fields shared across schemas. */
export const MetaAdComplianceFields = {
  /** EU DSA beneficiary name (required when targeting EU/EEA territories on Meta Ads). */
  dsaBeneficiary: Schema.optionalKey(MetaDsaPartyName),
  /** EU DSA payor name (required when targeting EU/EEA territories on Meta Ads). */
  dsaPayor: Schema.optionalKey(MetaDsaPartyName),
  /** Meta Special Ad Categories declared for campaign creation or post boost (`[]` when omitted). */
  specialAdCategories: Schema.optionalKey(
    Schema.Array(MetaSpecialAdCategory).check(Schema.isMaxLength(4)),
  ),
  /** Two-letter uppercase ISO 3166-1 alpha-2 country codes for Meta ad-set targeting (defaults to `["US"]`). */
  targetCountries: Schema.optionalKey(
    Schema.Array(Iso3166Alpha2Country).check(Schema.isMinLength(1), Schema.isMaxLength(250)),
  ),
};

export interface MetaAdComplianceInput {
  readonly dsaBeneficiary?: string | undefined;
  readonly dsaPayor?: string | undefined;
  readonly specialAdCategories?: readonly MetaSpecialAdCategory[] | undefined;
  readonly targetCountries?: readonly Iso3166Alpha2Country[] | undefined;
}

export interface MetaAdComplianceSelection {
  readonly dsaBeneficiary?: string;
  readonly dsaPayor?: string;
  readonly specialAdCategories?: readonly MetaSpecialAdCategory[];
  readonly targetCountries?: readonly Iso3166Alpha2Country[];
}

/** Copies only defined Meta Special Ad Category and EU DSA fields so omitted keys stay absent. */
export const pickMetaAdCompliance = (input: MetaAdComplianceInput): MetaAdComplianceSelection => ({
  ...(input.dsaBeneficiary !== undefined ? { dsaBeneficiary: input.dsaBeneficiary } : {}),
  ...(input.dsaPayor !== undefined ? { dsaPayor: input.dsaPayor } : {}),
  ...(input.specialAdCategories !== undefined
    ? { specialAdCategories: input.specialAdCategories }
    : {}),
  ...(input.targetCountries !== undefined ? { targetCountries: input.targetCountries } : {}),
});

/** Returns `true` when `NONE` is combined with another Meta Special Ad Category or an invalid category is given. */
export const hasInvalidMetaSpecialAdCategories = (input: {
  readonly network: AdNetwork;
  readonly specialAdCategories?: readonly string[] | undefined;
}): boolean => {
  if (input.network !== "meta" || input.specialAdCategories === undefined) {
    return false;
  }

  const normalized = input.specialAdCategories.map(normalizeMetaSpecialAdCategory);
  if (
    normalized.some(
      (category) => category !== "NONE" && !META_SPECIAL_AD_CATEGORY_SET.has(category),
    )
  ) {
    return true;
  }

  const unique = [...new Set(normalized)];

  return unique.includes("NONE") && unique.length > 1;
};

/** Returns `true` when a Meta proposal targets EU/EEA territories without both EU DSA party names. */
export const missingMetaEuDsaDisclosure = (input: {
  readonly dsaBeneficiary?: string | undefined;
  readonly dsaPayor?: string | undefined;
  readonly network: AdNetwork;
  readonly targetCountries?: readonly string[] | undefined;
}): boolean => {
  if (input.network !== "meta" || !requiresMetaEuDsa(input.targetCountries)) {
    return false;
  }

  const hasBeneficiary =
    input.dsaBeneficiary !== undefined && input.dsaBeneficiary.trim().length > 0;
  const hasPayor = input.dsaPayor !== undefined && input.dsaPayor.trim().length > 0;

  return !hasBeneficiary || !hasPayor;
};

const validateMetaSpecialAdCategories = (
  specialAdCategories: readonly string[] | undefined,
): string | null => {
  if (specialAdCategories === undefined) {
    return null;
  }

  const normalized = specialAdCategories.map(normalizeMetaSpecialAdCategory);
  const invalid = normalized.find(
    (category) => category !== "NONE" && !META_SPECIAL_AD_CATEGORY_SET.has(category),
  );
  if (invalid !== undefined) {
    return `Unsupported Meta Special Ad Category "${invalid}". Allowed values: ${META_SPECIAL_AD_CATEGORIES.join(", ")}, NONE.`;
  }

  const unique = [...new Set(normalized)];

  return unique.includes("NONE") && unique.length > 1
    ? 'Meta Special Ad Category "NONE" cannot be combined with other special ad categories.'
    : null;
};

const validateMetaTargetCountries = (
  targetCountries: readonly string[] | undefined,
): string | null => {
  if (targetCountries === undefined) {
    return null;
  }

  if (targetCountries.length === 0) {
    return "targetCountries must contain at least one two-letter uppercase ISO 3166-1 alpha-2 country code.";
  }

  const invalidCountry = targetCountries.find((code) => !ISO_ALPHA2_RE.test(code));

  return invalidCountry !== undefined
    ? `Invalid ISO 3166-1 alpha-2 country code "${invalidCountry}" in targetCountries (expected two uppercase letters such as "US" or "FR").`
    : null;
};

const validateMetaEuDsaParties = (input: {
  readonly dsaBeneficiary?: string | undefined;
  readonly dsaPayor?: string | undefined;
  readonly targetCountries?: readonly string[] | undefined;
}): string | null => {
  if (input.dsaBeneficiary !== undefined && input.dsaBeneficiary.trim().length === 0) {
    return "dsaBeneficiary must be a non-empty string when provided.";
  }

  if (input.dsaPayor !== undefined && input.dsaPayor.trim().length === 0) {
    return "dsaPayor must be a non-empty string when provided.";
  }

  if (
    requiresMetaEuDsa(input.targetCountries) &&
    (input.dsaBeneficiary === undefined || input.dsaPayor === undefined)
  ) {
    return "Meta ads targeting EU/EEA territories require both dsaBeneficiary and dsaPayor under the EU Digital Services Act (DSA).";
  }

  return null;
};

/**
 * Validates Meta Ads Special Ad Categories and EU Digital Services Act (DSA) beneficiary/payor
 * disclosures. Returns an actionable error message when invalid, or `null` when compliant.
 */
export const validateMetaAdCompliance = (input: {
  readonly dsaBeneficiary?: string | undefined;
  readonly dsaPayor?: string | undefined;
  readonly network: AdNetwork;
  readonly specialAdCategories?: readonly string[] | undefined;
  readonly targetCountries?: readonly string[] | undefined;
}): string | null => {
  if (input.network !== "meta") {
    return null;
  }

  return (
    validateMetaSpecialAdCategories(input.specialAdCategories) ??
    validateMetaTargetCountries(input.targetCountries) ??
    validateMetaEuDsaParties(input)
  );
};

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
  currentBudgetMinorUnits: number,
  proposedBudgetMinorUnits: number,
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
export const exceedsBudgetChangeLimit = (
  baselineMinorUnits: number,
  proposedMinorUnits: number,
  maxDeltaPct: number,
): boolean =>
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
  ...MetaAdComplianceFields,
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
  proposedDailyBudgetCents: number,
  currentMonthSpendCents: number,
  remainingDaysInMonth: number,
  committedDailyBudgetCents = 0,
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
