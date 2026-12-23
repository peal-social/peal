import * as Boolean from "effect/Boolean";
import * as DateTime from "effect/DateTime";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/** USD plan tiers. Scale adds a monthly price for each social account past the ones it includes. */
export const PlanTier = Schema.Literals(["free", "pro", "agency", "scale", "selfHosted"]).annotate({
  description:
    "Peal billing tier: free, pro ($29), agency ($49), scale ($99 plus $1 per account past 100), or selfHosted ($0).",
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
  /** Monthly price of each account past `includedSocialAccounts`; `null` when the plan sells none. */
  readonly extraSocialAccountUsdCents: number | null;
  readonly includedMonthlyStandardXPosts: number | null;
  /** Accounts covered by `monthlyPriceUsdCents`; `null` when every account is. */
  readonly includedSocialAccounts: number | null;
  /** Hard limit on connected accounts; `null` when the plan has none. */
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

/** Scale covers this many accounts, then charges this much a month for each one after them. */
export const scaleAccountPricing = {
  extraSocialAccountUsdCents: 100,
  includedSocialAccounts: 100,
} as const;

/** Canonical USD pricing table (`$0 / $29 / $49 / $99` + `$0` AGPL self-hosted). */
export const planRateCard: Readonly<Record<PlanTier, PlanEntitlements>> = {
  agency: {
    adsWriteApprovalEnabled: true,
    clientConnectLinksIncluded: true,
    extraSocialAccountUsdCents: null,
    includedMonthlyStandardXPosts: 500,
    includedSocialAccounts: 30,
    maxSocialAccounts: 30,
    mcpAndApiIncluded: true,
    monthlyPriceUsdCents: 4900,
    tier: "agency",
    unlimitedWeeklyReviewLinks: true,
  },
  free: {
    adsWriteApprovalEnabled: false,
    clientConnectLinksIncluded: false,
    extraSocialAccountUsdCents: null,
    includedMonthlyStandardXPosts: 0,
    includedSocialAccounts: 3,
    maxSocialAccounts: 3,
    mcpAndApiIncluded: true,
    monthlyPriceUsdCents: 0,
    tier: "free",
    unlimitedWeeklyReviewLinks: true,
  },
  pro: {
    adsWriteApprovalEnabled: true,
    clientConnectLinksIncluded: false,
    extraSocialAccountUsdCents: null,
    includedMonthlyStandardXPosts: 200,
    includedSocialAccounts: 10,
    maxSocialAccounts: 10,
    mcpAndApiIncluded: true,
    monthlyPriceUsdCents: 2900,
    tier: "pro",
    unlimitedWeeklyReviewLinks: true,
  },
  scale: {
    adsWriteApprovalEnabled: true,
    clientConnectLinksIncluded: true,
    extraSocialAccountUsdCents: scaleAccountPricing.extraSocialAccountUsdCents,
    includedMonthlyStandardXPosts: 1000,
    includedSocialAccounts: scaleAccountPricing.includedSocialAccounts,
    maxSocialAccounts: null,
    mcpAndApiIncluded: true,
    monthlyPriceUsdCents: 9900,
    tier: "scale",
    unlimitedWeeklyReviewLinks: true,
  },
  selfHosted: {
    adsWriteApprovalEnabled: true,
    clientConnectLinksIncluded: true,
    extraSocialAccountUsdCents: null,
    includedMonthlyStandardXPosts: null,
    includedSocialAccounts: null,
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
 * How many social accounts a workspace can use, or `null` for no limit. An owner's Free allowance
 * covers their oldest Free workspace only, so splitting accounts across Free workspaces gains nothing.
 */
export const socialAccountLimit = (input: {
  readonly billingEnabled: boolean;
  readonly freeAllowanceTaken?: boolean | undefined;
  readonly tier: PlanTier;
}): number | null =>
  input.billingEnabled && input.tier === "free" && input.freeAllowanceTaken === true
    ? 0
    : entitlementsFor(input.tier, input.billingEnabled).maxSocialAccounts;

/** Why a workspace can't connect or resume another account. */
export const accountLimitReason = (limit: number): string =>
  limit === 0
    ? "You already have a Free workspace, and only one can use accounts. Choose a paid plan for this one."
    : `Plan limit reached (${String(limit)} connected social accounts). Upgrade your plan, or disconnect an account you no longer use.`;

/** Connected accounts billed on top of the plan price. Always 0 on plans that sell no extra accounts. */
export const extraSocialAccounts = (tier: PlanTier, connectedAccounts: number): number => {
  const { extraSocialAccountUsdCents, includedSocialAccounts } = planRateCard[tier];

  return extraSocialAccountUsdCents === null || includedSocialAccounts === null
    ? 0
    : Math.max(0, Math.trunc(connectedAccounts) - includedSocialAccounts);
};

/** Full monthly price of a plan with this many connected accounts, before X usage and tax. */
export const monthlyPlanUsdCents = (tier: PlanTier, connectedAccounts: number): number => {
  const { extraSocialAccountUsdCents, monthlyPriceUsdCents } = planRateCard[tier];

  return extraSocialAccountUsdCents === null
    ? monthlyPriceUsdCents
    : monthlyPriceUsdCents +
        extraSocialAccounts(tier, connectedAccounts) * extraSocialAccountUsdCents;
};

/**
 * Quantity for the plan's Stripe subscription item. It is the account count once extra accounts are
 * billed, and 1 otherwise: Pro and Agency are flat prices that Stripe would multiply, and the first
 * tier of Scale costs the same for any quantity up to the accounts it includes.
 */
export const planSubscriptionQuantity = (tier: PlanTier, connectedAccounts: number): number =>
  extraSocialAccounts(tier, connectedAccounts) > 0 ? Math.trunc(connectedAccounts) : 1;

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
