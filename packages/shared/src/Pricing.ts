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

/** Canonical V1 flat USD pricing table (`$0 / $29 / $49 / $99` + `$0` AGPL self-hosted). */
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
    includedMonthlyStandardXPosts: 30,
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
  input.billingEnabled && input.tier !== "selfHosted" && input.xBillingMode !== "byoApp";
