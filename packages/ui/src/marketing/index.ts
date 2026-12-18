import { allSocialPlatforms } from "@peal/shared/Platforms";
import { platformRules } from "@peal/shared/PostText";
import type { PlanTier } from "@peal/shared/Pricing";
import { planRateCard } from "@peal/shared/Pricing";
import {
  adNetworkMeta,
  formatInteger,
  formatUsdCents,
  socialPlatformMeta,
} from "../tokens/index.ts";

export { planRateCard } from "@peal/shared/Pricing";
export {
  adNetworkMeta,
  formatInteger,
  formatUsdCents,
  pealBrandColors,
  pealMark,
  socialPlatformMeta,
} from "../tokens/index.ts";

/** Canonical server-enforced direct upload limits matching `MediaStorage` (`@peal/server`). */
export const pealMediaUploadLimits = {
  imageMb: 50,
  pdfMb: 100,
  videoGb: 1,
} as const;

export interface MarketingPricingCard {
  readonly badge: string;
  readonly ctaHref: string;
  readonly ctaLabel: string;
  readonly description: string;
  readonly featured: boolean;
  readonly highlights: readonly string[];
  readonly name: string;
  readonly priceLabel: string;
  readonly tier: PlanTier;
}

export interface MarketingPlatformSpec {
  readonly followUps: string;
  readonly id: (typeof allSocialPlatforms)[number];
  readonly label: string;
  readonly maxMedia: string;
  readonly mediaRequired: boolean;
  readonly notes: string;
  readonly textLimit: string;
}

export const siteNavLinks = [
  { href: "/#features", label: "Features" },
  { href: "/#pricing", label: "Pricing" },
  { href: "/docs", label: "Docs" },
  { href: "/docs/mcp", label: "MCP & SDKs" },
  { href: "/blog", label: "Blog" },
  { href: "/changelog", label: "Changelog" },
] as const;

const tierCopy: Readonly<
  Record<
    PlanTier,
    {
      readonly badge: string;
      readonly ctaHref: string;
      readonly ctaLabel: string;
      readonly description: string;
      readonly featured: boolean;
      readonly name: string;
    }
  >
> = {
  agency: {
    badge: "Most popular for agencies",
    ctaHref: "https://app.peal.social/onboarding/welcome?plan=agency",
    ctaLabel: `Start Agency (${formatUsdCents(planRateCard.agency.monthlyPriceUsdCents)}/mo)`,
    description: `${String(planRateCard.agency.maxSocialAccounts ?? 0)} connected social accounts, zero-login mobile client review batches, and zero-password OAuth connect links.`,
    featured: true,
    name: "Agency",
  },
  free: {
    badge: "No credit card required",
    ctaHref: "https://app.peal.social/onboarding/welcome",
    ctaLabel: "Start free",
    description:
      "Full 8-network scheduling, Remote MCP, TypeScript/Python SDKs, and read-only Ads analytics.",
    featured: false,
    name: "Free",
  },
  pro: {
    badge: "Solo & lean teams",
    ctaHref: "https://app.peal.social/onboarding/welcome?plan=pro",
    ctaLabel: `Start Pro (${formatUsdCents(planRateCard.pro.monthlyPriceUsdCents)}/mo)`,
    description: `${String(planRateCard.pro.maxSocialAccounts ?? 0)} connected social accounts, human-approved Ads Change Sheets, and ${formatInteger(planRateCard.pro.includedMonthlyStandardXPosts ?? 0)} monthly standard X posts.`,
    featured: false,
    name: "Pro",
  },
  scale: {
    badge: "High-volume studios",
    ctaHref: "https://app.peal.social/onboarding/welcome?plan=scale",
    ctaLabel: `Start Scale (${formatUsdCents(planRateCard.scale.monthlyPriceUsdCents)}/mo)`,
    description: `${String(planRateCard.scale.maxSocialAccounts ?? 0)} social accounts, ${formatInteger(planRateCard.scale.includedMonthlyStandardXPosts ?? 0)} monthly standard X posts, unlimited seats, and agency approval workflows.`,
    featured: false,
    name: "Scale",
  },
  selfHosted: {
    badge: "AGPL-3.0-only",
    ctaHref: "/docs/self-hosting",
    ctaLabel: "Self-host with Docker",
    description:
      "Run Peal on your own VPS with 2 containers (peal + postgres:18). Unlimited accounts, zero billing locks.",
    featured: false,
    name: "Self-Hosted",
  },
};

const orderedTiers: readonly PlanTier[] = ["free", "pro", "agency", "scale", "selfHosted"];

/** Flat USD pricing cards derived directly from `@peal/shared/Pricing` (`planRateCard`). */
export const marketingPricingCards: readonly MarketingPricingCard[] = orderedTiers.map((tier) => {
  const ent = planRateCard[tier];
  const copy = tierCopy[tier];
  const accountsText =
    ent.maxSocialAccounts === null
      ? "Unlimited social accounts"
      : `Up to ${String(ent.maxSocialAccounts)} social accounts`;
  const xAllowanceText =
    ent.includedMonthlyStandardXPosts === null
      ? "Unlimited X posts (bring your own X App)"
      : `${formatInteger(ent.includedMonthlyStandardXPosts)} included standard X posts/mo (link posts blocked on Cloud)`;

  const highlights: string[] = [
    accountsText,
    "Unlimited team members (0 per-seat fees)",
    "Remote MCP, HTTP API, CLI & Fern SDKs included",
    xAllowanceText,
  ];

  if (ent.adsWriteApprovalEnabled) {
    highlights.push("Human-approved Meta & Google Ads Change Sheets + 1-click rollback");
  } else {
    highlights.push("Read-only Meta & Google Ads analytics included");
  }

  if (ent.unlimitedWeeklyReviewLinks) {
    highlights.push("Unlimited zero-login /review/:token & /connect/:token client links");
  }

  return {
    badge: copy.badge,
    ctaHref: copy.ctaHref,
    ctaLabel: copy.ctaLabel,
    description: copy.description,
    featured: copy.featured,
    highlights,
    name: copy.name,
    priceLabel:
      tier === "selfHosted" ? "$0 forever" : `${formatUsdCents(ent.monthlyPriceUsdCents)}/mo`,
    tier,
  };
});

const platformNotes: Readonly<Record<(typeof allSocialPlatforms)[number], string>> = {
  bluesky: "Native AT Protocol threads, 2 MB image check, and alt text.",
  facebook: "Facebook Pages feed, Reels, Stories, and first comment.",
  instagram: "Feed carousels, Reels, Stories (photo & video), and first comment.",
  linkedin: `Personal & Company Pages, PDF carousels up to ${String(pealMediaUploadLimits.pdfMb)} MB, and first comment.`,
  threads: "Native Threads posts, polls (2–4 choices), and up to 20 mixed media items.",
  tiktok: "Direct Post + Draft/Inbox, 5-min post-publish visibility check, watermark warning.",
  x: "Threads, polls, standard $0.015 X posts ($0.20 link posts blocked on Peal Cloud; BYO X App or self-host supported).",
  youtube: `Shorts & standard video (up to ${String(pealMediaUploadLimits.videoGb)} GB via Peal media upload) plus optional pinned first comment.`,
};

/** Platform specifications derived directly from `@peal/shared/PostText` (`platformRules`). */
export const marketingPlatformSpecs: readonly MarketingPlatformSpec[] = allSocialPlatforms.map(
  (platform) => {
    const rules = platformRules[platform];
    const primaryLimit = rules.textLimits[0];
    const textLimit =
      primaryLimit === undefined
        ? "Platform default"
        : `${String(primaryLimit.maximum)} ${primaryLimit.unit}`;

    let followUps = "Single post";

    if (rules.followUps?.kind === "thread") {
      followUps = `Threads (up to ${String(rules.followUps.maximum + 1)} parts)`;
    } else if (rules.followUps?.kind === "comment") {
      followUps = "First comment";
    }

    return {
      followUps,
      id: platform,
      label: socialPlatformMeta[platform].label,
      maxMedia: rules.maxMedia === undefined ? "Platform default" : String(rules.maxMedia),
      mediaRequired: rules.mediaRequired,
      notes: platformNotes[platform],
      textLimit,
    };
  },
);

export const marketingAdNetworks = [
  {
    description:
      "Read-only by default, explicit attribution windows (1d_view_7d_click), 1-click organic post boost via Change Sheet, and hard USD spend caps.",
    id: "meta" as const,
    label: adNetworkMeta.meta.label,
  },
  {
    description:
      "Google Ads API v26 campaigns, search/Performance Max metrics, negative keyword Change Sheets, live read-back verification, and 1-click rollback.",
    id: "google" as const,
    label: adNetworkMeta.google.label,
  },
] as const;
