import * as Boolean from "effect/Boolean";
import * as DateTime from "effect/DateTime";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/** Flat, transparent USD plan tiers (zero feature meters or per-seat add-ons). */
export const PlanTier = Schema.Literals(["free", "pro", "agency", "scale", "selfHosted"]).annotate({
  description: "Peal billing tier: free, pro ($29), agency ($49), scale ($99), or selfHosted ($0).",
  identifier: "PlanTier",
});
export type PlanTier = typeof PlanTier.Type;

export const XBillingMode = Schema.Literals([
  "includedAllowance",
  "atCostCapped",
  "byoApp",
]).annotate({
  description:
    "How a workspace handles X API publishing costs beyond its included monthly standard-post allowance.",
  identifier: "XBillingMode",
});
export type XBillingMode = typeof XBillingMode.Type;

export interface PlanEntitlements {
  readonly adsWriteApprovalEnabled: boolean;
  readonly clientConnectLinksIncluded: boolean;
  readonly includedMonthlyStandardXPosts: number | null;
  readonly maxSocialAccounts: number | null;
  readonly mcpAndApiIncluded: boolean;
  readonly monthlyPriceUsdCents: number;
  readonly tier: PlanTier;
  readonly unlimitedWeeklyReviewLinks: boolean;
}

/**
 * X API pass-through cost benchmarks (USD cents, December 2026) used by the
 * X API margin guardrail so flat-rate plans never run negative on link-heavy X volume.
 */
export const xApiCostCents = {
  /** $0.005 per analytics read (X analytics is opt-in per account). */
  analyticsRead: 0.5,
  /** $0.20 per post or self-reply containing an outbound link. */
  linkPost: 20,
  /** $0.015 per standard text/media post without a link. */
  standardPost: 1.5,
} as const;

/** Canonical flat USD pricing table (`$0 / $29 / $49 / $99` + `$0` AGPL self-hosted). */
export const planRateCard: Readonly<Record<PlanTier, PlanEntitlements>> = {
  agency: {
    adsWriteApprovalEnabled: true,
    clientConnectLinksIncluded: true,
    includedMonthlyStandardXPosts: 500,
    maxSocialAccounts: 30,
    mcpAndApiIncluded: true,
    monthlyPriceUsdCents: 4900,
    tier: "agency",
    unlimitedWeeklyReviewLinks: true,
  },
  free: {
    adsWriteApprovalEnabled: false,
    clientConnectLinksIncluded: false,
    includedMonthlyStandardXPosts: 0,
    maxSocialAccounts: 3,
    mcpAndApiIncluded: true,
    monthlyPriceUsdCents: 0,
    tier: "free",
    unlimitedWeeklyReviewLinks: false,
  },
  pro: {
    adsWriteApprovalEnabled: true,
    clientConnectLinksIncluded: false,
    includedMonthlyStandardXPosts: 200,
    maxSocialAccounts: 10,
    mcpAndApiIncluded: true,
    monthlyPriceUsdCents: 2900,
    tier: "pro",
    unlimitedWeeklyReviewLinks: false,
  },
  scale: {
    adsWriteApprovalEnabled: true,
    clientConnectLinksIncluded: true,
    includedMonthlyStandardXPosts: 1000,
    maxSocialAccounts: 100,
    mcpAndApiIncluded: true,
    monthlyPriceUsdCents: 9900,
    tier: "scale",
    unlimitedWeeklyReviewLinks: true,
  },
  selfHosted: {
    adsWriteApprovalEnabled: true,
    clientConnectLinksIncluded: true,
    includedMonthlyStandardXPosts: null,
    maxSocialAccounts: null,
    mcpAndApiIncluded: true,
    monthlyPriceUsdCents: 0,
    tier: "selfHosted",
    unlimitedWeeklyReviewLinks: true,
  },
};

/** Returns flat entitlements for `tier`; when billing is disabled (self-hosted), returns unlimited. */
export const entitlementsFor = (tier: PlanTier, billingEnabled = true): PlanEntitlements =>
  billingEnabled ? planRateCard[tier] : planRateCard.selfHosted;

/**
 * On Peal Cloud (`billingEnabled` and `tier !== "selfHosted"`), X posts and self-replies containing
 * outbound links ($0.20/link post) are hard-blocked unless the workspace uses its own X Developer
 * App (`byoApp`) or self-hosts Peal (`selfHosted` / `billingEnabled: false`).
 */
export const isXLinkPostBlocked = (input: {
  readonly billingEnabled: boolean;
  readonly tier: PlanTier;
  readonly xBillingMode: XBillingMode;
}): boolean =>
  Boolean.every([
    input.billingEnabled,
    input.tier !== "selfHosted",
    input.xBillingMode !== "byoApp",
  ]);

/**
 * Returns `true` when a Peal Cloud plan includes no X posts at all, so nothing can be published to X
 * until the workspace upgrades or uses its own X Developer App (`byoApp`). This does not depend on
 * the month or on usage, unlike an allowance that has run out.
 */
export const isXPostingUnavailableOnPlan = (input: {
  readonly billingEnabled: boolean;
  readonly tier: PlanTier;
  readonly xBillingMode: XBillingMode;
}): boolean =>
  Boolean.and(
    isXLinkPostBlocked(input),
    entitlementsFor(input.tier, input.billingEnabled).includedMonthlyStandardXPosts === 0,
  );

/**
 * Returns `true` when a workspace is eligible to bill X overages under `atCostCapped`:
 * the workspace must be on a paid plan (`tier !== "free"`) with a saved payment method
 * (`hasPaymentMethod === true`) and have `xBillingMode === "atCostCapped"`.
 */
export const canUseAtCostCappedX = (input: {
  readonly hasPaymentMethod: boolean;
  readonly tier: PlanTier;
  readonly xBillingMode: XBillingMode;
}): boolean =>
  Boolean.every([
    input.xBillingMode === "atCostCapped",
    input.tier !== "free",
    input.hasPaymentMethod,
  ]);

/** Returns the UTC calendar month key (`YYYY-MM`) for a `DateTime.Utc` or epoch millisecond timestamp. */
export const utcYearMonth = (now: DateTime.Utc | number): string => {
  const utc = Predicate.isNumber(now) ? DateTime.makeUnsafe(now) : now;

  return DateTime.formatIsoDateUtc(utc).slice(0, 7);
};

/**
 * Returns `true` when `currentMonth` (`YYYY-MM`) is strictly later than `previousMonth`,
 * or when legacy persisted state has a missing/empty `previousMonth` and `currentMonth` is non-empty.
 */
export const hasUsageMonthAdvanced = (
  previousMonth: string | undefined,
  currentMonth: string,
): boolean =>
  currentMonth !== "" &&
  (previousMonth === undefined || previousMonth === "" || previousMonth < currentMonth);

export interface EffectiveMonthlyXUsage {
  readonly currentMonth: string;
  readonly rolledOver: boolean;
  readonly xMonthSpendCents: number;
  readonly xStandardPostsUsed: number;
}

/**
 * Returns the effective monthly X post usage and spend for `now`, automatically rolling over to
 * zero when the UTC calendar month advances past `state.usageMonth` (or when legacy persisted
 * state has no `usageMonth` recorded yet, preventing pre-rollover capped workspaces from staying locked).
 */
export const effectiveMonthlyXUsage = (
  state: {
    readonly usageMonth?: string | undefined;
    readonly xMonthSpendCents: number;
    readonly xStandardPostsUsed: number;
  },
  now: DateTime.Utc | number,
): EffectiveMonthlyXUsage => {
  const currentMonth = utcYearMonth(now);
  if (hasUsageMonthAdvanced(state.usageMonth, currentMonth)) {
    return {
      currentMonth,
      rolledOver: true,
      xMonthSpendCents: 0,
      xStandardPostsUsed: 0,
    };
  }

  return {
    currentMonth,
    rolledOver: false,
    xMonthSpendCents: state.xMonthSpendCents,
    xStandardPostsUsed: state.xStandardPostsUsed,
  };
};

const freeStandardXAllowance = planRateCard.free.includedMonthlyStandardXPosts ?? 0;
const proStandardXAllowance = planRateCard.pro.includedMonthlyStandardXPosts ?? 0;
const agencyStandardXAllowance = planRateCard.agency.includedMonthlyStandardXPosts ?? 0;
const scaleStandardXAllowance = planRateCard.scale.includedMonthlyStandardXPosts ?? 0;

/**
 * Computes the whole-cent pass-through charge for publishing `postCount` standard X posts
 * (e.g. a single post or multi-part X thread) starting from `standardPostsUsed`.
 * Uses integer cent ceilings (`Math.ceil(1.5) = 2` cents per over-allowance standard post);
 * Cloud link posts are hard-blocked via `isXLinkPostBlocked` before reaching this calculation.
 */
export const computeXPostUsageChargeCents = (input: {
  readonly billingEnabled: boolean;
  readonly postCount: number;
  readonly standardPostsUsed: number;
  readonly tier: PlanTier;
  readonly xBillingMode: XBillingMode;
}): number => {
  if (
    Boolean.some([
      !input.billingEnabled,
      input.tier === "selfHosted",
      input.xBillingMode === "byoApp",
    ])
  ) {
    return 0;
  }

  const allowance =
    Number(input.tier === "free") * freeStandardXAllowance +
    Number(input.tier === "pro") * proStandardXAllowance +
    Number(input.tier === "agency") * agencyStandardXAllowance +
    Number(input.tier === "scale") * scaleStandardXAllowance;

  const normalizedCount = Math.max(1, Math.trunc(input.postCount));
  const remainingIncluded = Math.max(0, allowance - input.standardPostsUsed);
  const overagePosts = Math.max(0, normalizedCount - remainingIncluded);

  return overagePosts * Math.ceil(xApiCostCents.standardPost);
};
