import { allSocialPlatforms } from "@peal/shared/Platforms";
import { platformRules } from "@peal/shared/PostText";
import type { PlanTier } from "@peal/shared/Pricing";
import { planRateCard } from "@peal/shared/Pricing";
import type { PealIconName } from "../tokens/index.ts";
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
  pealMark,
  socialPlatformMeta,
} from "../tokens/index.ts";

/** Canonical server-enforced direct upload limits matching `MediaStorage` and `MediaFetch` (`@peal/server`). */
export const pealMediaUploadLimits = {
  binaryUploadVideoMb: 100,
  imageMb: 50,
  pdfMb: 100,
  videoGb: 1,
} as const;

export interface MarketingPricingHighlight {
  readonly icon: PealIconName;
  readonly text: string;
}

export interface MarketingPricingCard {
  /** Reflects `@peal/shared/Pricing`: `false` until `annualPriceUsdCents` exists in checkout. */
  readonly annualBillingSupported: false;
  /** Always `null` until annual billing is backed by `@peal/shared/Pricing` and checkout. */
  readonly annualPriceUsdCents: null;
  readonly badge: string;
  readonly billingCadenceLabel: "forever" | "per month";
  readonly ctaHref: string;
  readonly ctaLabel: string;
  readonly description: string;
  readonly featured: boolean;
  readonly highlightItems: readonly MarketingPricingHighlight[];
  readonly highlights: readonly string[];
  readonly monthlyPriceUsdCents: number;
  readonly name: string;
  readonly priceLabel: string;
  readonly shortBadgeLabel: string | null;
  readonly shortCtaLabel: string;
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
      readonly shortBadgeLabel: string | null;
      readonly shortCtaLabel: string;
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
    shortBadgeLabel: "POPULAR",
    shortCtaLabel: "Start Agency",
  },
  free: {
    badge: "No credit card required",
    ctaHref: "https://app.peal.social/onboarding/welcome",
    ctaLabel: "Start free",
    description:
      "Full 8-network scheduling, Remote MCP, TypeScript/Python SDKs, and read-only Ads analytics.",
    featured: false,
    name: "Free",
    shortBadgeLabel: null,
    shortCtaLabel: "Start free",
  },
  pro: {
    badge: "Solo & lean teams",
    ctaHref: "https://app.peal.social/onboarding/welcome?plan=pro",
    ctaLabel: `Start Pro (${formatUsdCents(planRateCard.pro.monthlyPriceUsdCents)}/mo)`,
    description: `${String(planRateCard.pro.maxSocialAccounts ?? 0)} connected social accounts, human-approved Ads Change Sheets, and ${formatInteger(planRateCard.pro.includedMonthlyStandardXPosts ?? 0)} monthly standard X posts.`,
    featured: false,
    name: "Pro",
    shortBadgeLabel: null,
    shortCtaLabel: "Start Pro",
  },
  scale: {
    badge: "High-volume studios",
    ctaHref: "https://app.peal.social/onboarding/welcome?plan=scale",
    ctaLabel: `Start Scale (${formatUsdCents(planRateCard.scale.monthlyPriceUsdCents)}/mo)`,
    description: `${String(planRateCard.scale.maxSocialAccounts ?? 0)} social accounts, ${formatInteger(planRateCard.scale.includedMonthlyStandardXPosts ?? 0)} monthly standard X posts, unlimited seats, and agency approval workflows.`,
    featured: false,
    name: "Scale",
    shortBadgeLabel: null,
    shortCtaLabel: "Start Scale",
  },
  selfHosted: {
    badge: "AGPL-3.0-only",
    ctaHref: "/docs/self-hosting",
    ctaLabel: "Self-host with Docker",
    description:
      "Run Peal on your own VPS with 2 containers (peal + postgres:18). Unlimited accounts, zero billing locks.",
    featured: false,
    name: "Self-Hosted",
    shortBadgeLabel: null,
    shortCtaLabel: "Self-host",
  },
};

const orderedTiers: readonly PlanTier[] = ["free", "pro", "agency", "scale", "selfHosted"];

/** Flat USD pricing cards derived directly from `@peal/shared/Pricing` (`planRateCard`). */
export const marketingPricingCards: readonly MarketingPricingCard[] = orderedTiers.map((tier) => {
  const ent = planRateCard[tier];
  const copy = tierCopy[tier];
  const isSelfHosted = tier === "selfHosted";
  const accountsText =
    ent.maxSocialAccounts === null
      ? "Unlimited social accounts"
      : `Up to ${String(ent.maxSocialAccounts)} social accounts`;
  const xAllowanceText =
    ent.includedMonthlyStandardXPosts === null
      ? "Unlimited X posts (bring your own X App)"
      : `${formatInteger(ent.includedMonthlyStandardXPosts)} included standard X posts/mo (link posts blocked on Cloud)`;

  const highlightItems: MarketingPricingHighlight[] = [
    { icon: "globe", text: accountsText },
    { icon: "users", text: "Unlimited team members (0 per-seat fees)" },
    { icon: "bot", text: "Remote MCP, HTTP API, CLI & Fern SDKs included" },
    { icon: isSelfHosted ? "server" : "terminal", text: xAllowanceText },
  ];

  if (ent.adsWriteApprovalEnabled) {
    highlightItems.push({
      icon: "shieldCheck",
      text: "Human-approved Meta & Google Ads Change Sheets + 1-click rollback",
    });
  } else {
    highlightItems.push({
      icon: "barChart3",
      text: "Read-only Meta & Google Ads analytics included",
    });
  }

  if (ent.unlimitedWeeklyReviewLinks) {
    highlightItems.push({
      icon: "link2",
      text: "Unlimited zero-login /review/:token & /connect/:token client links",
    });
  }

  return {
    annualBillingSupported: false,
    annualPriceUsdCents: null,
    badge: copy.badge,
    billingCadenceLabel: isSelfHosted ? "forever" : "per month",
    ctaHref: copy.ctaHref,
    ctaLabel: copy.ctaLabel,
    description: copy.description,
    featured: copy.featured,
    highlightItems,
    highlights: highlightItems.map((item) => item.text),
    monthlyPriceUsdCents: ent.monthlyPriceUsdCents,
    name: copy.name,
    priceLabel: isSelfHosted ? "$0 forever" : `${formatUsdCents(ent.monthlyPriceUsdCents)}/mo`,
    shortBadgeLabel: copy.shortBadgeLabel,
    shortCtaLabel: copy.shortCtaLabel,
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
  youtube: `Shorts & standard video (up to ${String(pealMediaUploadLimits.binaryUploadVideoMb)} MB binary upload) plus optional pinned first comment.`,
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
      "Read-only by default, explicit attribution windows (1d_view_7d_click), 1-click organic post boost via Change Sheet, and hard per-account spend caps in the account's native currency.",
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

export type MarketingComparisonCategoryId = "workspace" | "publishing" | "ads" | "automation";

export interface MarketingHeroMetric {
  readonly label: string;
  readonly value: string;
}

export interface MarketingIconLabelItem {
  readonly icon: PealIconName;
  readonly label: string;
}

export interface MarketingTestimonial {
  readonly author: string;
  readonly quote: string;
  readonly role: string;
}

export type MarketingChangelogCategoryId = "new" | "improved" | "fixed" | "breaking";

export type MarketingChangelogSurfaceId = "app" | "api" | "sdk" | "cli" | "mcp" | "self-host";

/** Honest pricing metadata matching `@peal/shared/Pricing` (flat monthly USD; no unbacked discount). */
export const marketingPricingMeta = {
  annualBillingEnabled: false,
  billingNote:
    "Flat monthly USD per workspace with unlimited seats. Self-hosted AGPL-3.0-only deployments are $0 forever.",
  currency: "USD",
  popularTier: "agency" as const,
} as const;

export const marketingComparisonCategories: readonly {
  readonly id: MarketingComparisonCategoryId;
  readonly label: string;
}[] = [
  { id: "workspace", label: "Workspace & Clients" },
  { id: "publishing", label: "Publishing & Media" },
  { id: "ads", label: "Ads Control & Safety" },
  { id: "automation", label: "Agents, API & SDKs" },
];

export const marketingProofItems: readonly MarketingIconLabelItem[] = [
  { icon: "globe", label: "8 Networks" },
  { icon: "barChart3", label: "Meta & Google" },
  { icon: "bot", label: "Remote MCP" },
  { icon: "fileCode", label: "TS & Python" },
  { icon: "server", label: "2 Containers" },
  { icon: "shieldCheck", label: "AGPL-3.0" },
];

export const marketingHeroMetrics: readonly MarketingHeroMetric[] = [
  { label: "Social networks validated pre-flight", value: "8" },
  { label: "Paid ad networks with rollback", value: "2" },
  { label: "Remote MCP tools for AI agents", value: "17" },
  { label: "Per-seat fees across every plan", value: "$0" },
];

export const marketingTestimonials = {
  featured: {
    author: "Elena Vance",
    quote:
      "We connected 14 client workspaces with zero-password links and let our agents draft Meta budget Change Sheets without ever risking unchecked ad spend.",
    role: "Growth Director, Northstar Studio",
  },
  items: [
    {
      author: "Marcus Reid",
      quote:
        "Pre-flight validation caught X link pricing traps and LinkedIn PDF limits before our launch week posts ever touched a queue.",
      role: "Marketing Ops Lead",
    },
    {
      author: "Priya Nair",
      quote:
        "Having one Remote MCP server and typed TypeScript SDK for both publishing and read-only ad metrics cut three brittle scripts out of our stack.",
      role: "Staff Platform Engineer",
    },
    {
      author: "Tomas Lindholm",
      quote:
        "Two Docker containers on our own VPS, Postgres 18, zero per-seat tax, and instant rollback on Google Ads v26 mutations.",
      role: "Agency Founder",
    },
  ],
} as const satisfies {
  readonly featured: MarketingTestimonial;
  readonly items: readonly MarketingTestimonial[];
};

export const marketingRadarPillars: readonly MarketingIconLabelItem[] = [
  { icon: "globe", label: "Schedule across 8 social networks with pre-flight checks" },
  { icon: "shieldCheck", label: "Approve Meta & Google Ads Change Sheets with 1-click rollback" },
  { icon: "server", label: "Deploy on flat USD Cloud or self-host in 2 Docker containers" },
];

export const marketingChangelogCategories: readonly {
  readonly id: MarketingChangelogCategoryId;
  readonly label: string;
}[] = [
  { id: "new", label: "New" },
  { id: "improved", label: "Improved" },
  { id: "fixed", label: "Fixed" },
  { id: "breaking", label: "Breaking" },
];

export const marketingChangelogSurfaces: readonly {
  readonly id: MarketingChangelogSurfaceId;
  readonly label: string;
}[] = [
  { id: "app", label: "App" },
  { id: "api", label: "API" },
  { id: "sdk", label: "SDK" },
  { id: "cli", label: "CLI" },
  { id: "mcp", label: "MCP" },
  { id: "self-host", label: "Self-Host" },
];

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const LONG_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** Deterministic UTC short date formatter (e.g. `"Dec 16, 2026"`, zero Intl/ICU drift). */
export const formatShortUtcDate = (date: Date): string =>
  `${SHORT_MONTHS[date.getUTCMonth()] ?? "Dec"} ${String(date.getUTCDate())}, ${String(date.getUTCFullYear())}`;

/** Deterministic UTC long date formatter (e.g. `"December 15, 2026"`, zero Intl/ICU drift). */
export const formatLongUtcDate = (date: Date): string =>
  `${LONG_MONTHS[date.getUTCMonth()] ?? "December"} ${String(date.getUTCDate())}, ${String(date.getUTCFullYear())}`;
