import { allSocialPlatforms } from "@peal/shared/Platforms";
import { platformRules } from "@peal/shared/PostText";
import type { PlanTier } from "@peal/shared/Pricing";
import { planRateCard } from "@peal/shared/Pricing";
import {
  adNetworkMeta,
  formatUsdCents,
  pealBrandColors,
  pealMark,
  socialPlatformMeta,
} from "../tokens/index.ts";

export {
  adNetworkMeta,
  formatUsdCents,
  pealBrandColors,
  pealMark,
  socialPlatformMeta,
} from "../tokens/index.ts";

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
  { href: "/changelog", label: "Changelog" },
] as const;

export const sitePostHogConfig = {
  relayHost: "/pulse/site/e/",
  uiHost: "https://us.posthog.com",
} as const;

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
    ctaHref: "https://app.peal.social/signup?plan=agency",
    ctaLabel: "Start Agency ($49/mo)",
    description:
      "Flat agency pricing with zero-login mobile client review batches and zero-password OAuth connect links.",
    featured: true,
    name: "Agency",
  },
  free: {
    badge: "No credit card required",
    ctaHref: "https://app.peal.social/signup",
    ctaLabel: "Start free",
    description:
      "Full 8-network scheduling, Remote MCP, TypeScript/Python SDKs, and read-only Ads analytics.",
    featured: false,
    name: "Free",
  },
  pro: {
    badge: "Solo & lean teams",
    ctaHref: "https://app.peal.social/signup?plan=pro",
    ctaLabel: "Start Pro ($29/mo)",
    description:
      "10 connected social accounts, human-approved Ads Change Sheets, and 200 monthly standard X posts.",
    featured: false,
    name: "Pro",
  },
  scale: {
    badge: "High-volume studios",
    ctaHref: "https://app.peal.social/signup?plan=scale",
    ctaLabel: "Start Scale ($99/mo)",
    description:
      "100 social accounts, 1,000 monthly standard X posts, unlimited seats, and agency approval workflows.",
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
      : `${String(ent.includedMonthlyStandardXPosts)} included standard X posts/mo ($0.20 link guardrail)`;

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
  linkedin: "Personal & Company Pages, PDF carousels up to 100 MB, and first comment.",
  threads: "Native Threads posts, polls (2–4 choices), and up to 20 mixed media items.",
  tiktok: "Direct Post + Draft/Inbox, 5-min post-publish visibility check, watermark warning.",
  x: "Threads, polls, explicit $0.20 link-post guardrail, and 1-click move-link-to-self-reply.",
  youtube: "Shorts & standard video up to 256 GB plus optional pinned first comment.",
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

export const marketingBrandAccentHex = {
  blue: pealBrandColors.blue[500],
  blueDeep: pealBrandColors.blue[600],
  lavender: pealBrandColors.lavender[600],
  yellow: pealBrandColors.yellow[500],
} as const;

export const marketingMarkViewBox = pealMark.viewBox;
