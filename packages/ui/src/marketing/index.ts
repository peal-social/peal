import { allSocialPlatforms } from "@peal/shared/Platforms";
import { platformRules } from "@peal/shared/PostText";
import type { PlanTier } from "@peal/shared/Pricing";
import { planRateCard, scaleAccountPricing } from "@peal/shared/Pricing";
import type { PealIconName } from "../tokens/index.ts";
import {
  adNetworkMeta,
  formatInteger,
  formatUsdCents,
  socialPlatformMeta,
} from "../tokens/index.ts";

export { measureText, platformRules, xLinksIn } from "@peal/shared/PostText";
export {
  monthlyPlanUsdCents,
  planRateCard,
  scaleAccountPricing,
  xApiCostCents,
} from "@peal/shared/Pricing";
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
  /** The plan this one builds on, or `null` when the card lists everything itself. */
  readonly includesPlan: string | null;
  readonly monthlyPriceUsdCents: number;
  readonly name: string;
  /** The short list on the card: only what this plan adds to `includesPlan`. */
  readonly planItems: readonly string[];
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
    badge: "For client work",
    ctaHref: "https://app.peal.social/onboarding/welcome?plan=agency",
    ctaLabel: `Start Agency (${formatUsdCents(planRateCard.agency.monthlyPriceUsdCents)}/mo)`,
    description: `${String(planRateCard.agency.maxSocialAccounts ?? 0)} social accounts and ${formatInteger(planRateCard.agency.includedMonthlyStandardXPosts ?? 0)} X posts a month, with every feature.`,
    featured: true,
    name: "Agency",
    shortBadgeLabel: "AGENCIES",
    shortCtaLabel: "Start Agency",
  },
  free: {
    badge: "Try it with your own accounts",
    ctaHref: "https://app.peal.social/onboarding/welcome",
    ctaLabel: "Start free",
    description: `Schedule to ${String(allSocialPlatforms.length - 1)} networks, plus X with your own X app. ${String(planRateCard.free.maxSocialAccounts ?? 0)} social accounts, unlimited teammates, and no card needed. 1 Free workspace per person.`,
    featured: false,
    name: "Free",
    shortBadgeLabel: null,
    shortCtaLabel: "Start free",
  },
  pro: {
    badge: "For one brand",
    ctaHref: "https://app.peal.social/onboarding/welcome?plan=pro",
    ctaLabel: `Start Pro (${formatUsdCents(planRateCard.pro.monthlyPriceUsdCents)}/mo)`,
    description: `${String(planRateCard.pro.maxSocialAccounts ?? 0)} social accounts and ${formatInteger(planRateCard.pro.includedMonthlyStandardXPosts ?? 0)} X posts a month, with every feature.`,
    featured: false,
    name: "Pro",
    shortBadgeLabel: null,
    shortCtaLabel: "Start Pro",
  },
  scale: {
    badge: "For many brands",
    ctaHref: "https://app.peal.social/onboarding/welcome?plan=scale",
    ctaLabel: `Start Scale (${formatUsdCents(planRateCard.scale.monthlyPriceUsdCents)}/mo)`,
    description: `${String(scaleAccountPricing.includedSocialAccounts)} social accounts, then ${formatUsdCents(scaleAccountPricing.extraSocialAccountUsdCents)} a month for each extra account, and ${formatInteger(planRateCard.scale.includedMonthlyStandardXPosts ?? 0)} X posts a month, with every feature.`,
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
      "Run Peal on your own server with Docker Compose. It's free, with no limits on accounts or teammates.",
    featured: false,
    name: "Self-hosted",
    shortBadgeLabel: null,
    shortCtaLabel: "Self-host",
  },
};

const xAllowanceHighlight = (included: number | null): string => {
  if (included === null) {
    return "X posts with your own X app";
  }

  return included === 0
    ? "X posts with your own X app (none included)"
    : `${formatInteger(included)} X posts a month, without links`;
};

const accountAllowanceHighlight = (tier: PlanTier): string => {
  const { extraSocialAccountUsdCents, includedSocialAccounts } = planRateCard[tier];
  if (includedSocialAccounts === null) {
    return "Unlimited social accounts";
  }

  return extraSocialAccountUsdCents === null
    ? `Up to ${String(includedSocialAccounts)} social accounts`
    : `${String(includedSocialAccounts)} social accounts, then ${formatUsdCents(extraSocialAccountUsdCents)} a month each`;
};

const planItemsFor = (tier: PlanTier): readonly string[] => {
  const { includedMonthlyStandardXPosts, includedSocialAccounts } = planRateCard[tier];

  if (includedSocialAccounts === null || includedMonthlyStandardXPosts === null) {
    return ["No limit on social accounts", "Unlimited teammates", "X posts with your own X app"];
  }

  const accounts = `${formatInteger(includedSocialAccounts)} social accounts`;

  if (tier === "free") {
    return [
      accounts,
      "1 Free workspace per person",
      "Unlimited teammates",
      "MCP server, API, and CLI",
      "Ads results and approvals",
      "Client review links",
      "X with your own X app",
    ];
  }

  const xPosts = `${formatInteger(includedMonthlyStandardXPosts)} X posts a month`;

  if (tier === "scale") {
    return [
      accounts,
      `${formatUsdCents(scaleAccountPricing.extraSocialAccountUsdCents)} a month for each extra account`,
      xPosts,
    ];
  }

  return tier === "pro" ? [accounts, xPosts, "X results"] : [accounts, xPosts];
};

const includesPlan: Readonly<Record<PlanTier, string | null>> = {
  agency: "Pro",
  free: null,
  pro: "Free",
  scale: "Agency",
  selfHosted: null,
};

const orderedTiers: readonly PlanTier[] = ["free", "pro", "agency", "scale", "selfHosted"];

/** USD pricing cards derived directly from `@peal/shared/Pricing` (`planRateCard`). */
export const marketingPricingCards: readonly MarketingPricingCard[] = orderedTiers.map((tier) => {
  const ent = planRateCard[tier];
  const copy = tierCopy[tier];
  const isSelfHosted = tier === "selfHosted";
  const accountsText = accountAllowanceHighlight(tier);
  const xAllowanceText = xAllowanceHighlight(ent.includedMonthlyStandardXPosts);

  const highlightItems: MarketingPricingHighlight[] = [
    { icon: "globe", text: accountsText },
    ...(tier === "free" ? [{ icon: "layers" as const, text: "1 Free workspace per person" }] : []),
    { icon: "users", text: "Unlimited teammates" },
    { icon: "bot", text: "MCP server, API, SDKs, and command line" },
    { icon: isSelfHosted ? "server" : "terminal", text: xAllowanceText },
  ];

  highlightItems.push(
    { icon: "circleCheck", text: "Client review links" },
    { icon: "barChart3", text: "Meta and Google Ads results" },
    { icon: "shieldCheck", text: "Ad changes with owner approval and rollback" },
    { icon: "link2", text: "Links for clients to connect their accounts" },
  );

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
    includesPlan: includesPlan[tier],
    monthlyPriceUsdCents: ent.monthlyPriceUsdCents,
    name: copy.name,
    planItems: planItemsFor(tier),
    priceLabel: isSelfHosted ? "$0 forever" : `${formatUsdCents(ent.monthlyPriceUsdCents)}/mo`,
    shortBadgeLabel: copy.shortBadgeLabel,
    shortCtaLabel: copy.shortCtaLabel,
    tier,
  };
});

const platformNotes: Readonly<Record<(typeof allSocialPlatforms)[number], string>> = {
  bluesky: "Posts and threads, with up to 4 images of 2 MB each and alt text.",
  facebook: "Page posts with photos or video, Reels, Stories, and a first comment.",
  instagram: "Carousels, Reels, photo and video Stories, and a first comment.",
  linkedin: `Personal profiles and company Pages, with images, video, and PDF carousels up to ${String(pealMediaUploadLimits.pdfMb)} MB. First comments on company Pages.`,
  threads: "Text, images, and video, with up to 20 in a carousel.",
  tiktok:
    "Videos and photos. Publish directly, or send the post to your TikTok inbox to finish there.",
  x: "Posts and threads. To include links, use your own X app or self-host.",
  youtube: `Shorts and videos up to ${String(pealMediaUploadLimits.binaryUploadVideoMb)} MB, and a first comment (pending Google approval on Peal Cloud).`,
};

/** Platform specifications derived directly from `@peal/shared/PostText` (`platformRules`). */
export const marketingPlatformSpecs: readonly MarketingPlatformSpec[] = allSocialPlatforms.map(
  (platform) => {
    const rules = platformRules[platform];
    const primaryLimit = rules.textLimits[0];
    const textLimit =
      primaryLimit === undefined
        ? "No fixed limit"
        : `${formatInteger(primaryLimit.maximum)} ${primaryLimit.unit === "utf8Bytes" ? "bytes" : "characters"}`;

    let followUps = "Single post";

    if (rules.followUps?.kind === "thread") {
      followUps = `Threads of up to ${String(rules.followUps.maximum + 1)} posts`;
    } else if (rules.followUps?.kind === "comment") {
      followUps =
        platform === "youtube"
          ? "First comment (pending Google approval on Peal Cloud)"
          : "First comment";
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
      "See your results. Agents can propose budget changes and pause or resume campaigns, and an owner approves.",
    id: "meta" as const,
    label: adNetworkMeta.meta.label,
  },
  {
    description:
      "See your results. Agents can propose budget changes, pauses, and negative keywords, and an owner approves.",
    id: "google" as const,
    label: adNetworkMeta.google.label,
  },
] as const;

export type MarketingComparisonCategoryId = "workspace" | "publishing" | "ads" | "automation";

export type MarketingChangelogCategoryId = "new" | "improved" | "fixed" | "breaking";

export type MarketingChangelogSurfaceId = "app" | "api" | "sdk" | "cli" | "mcp" | "self-host";

/** Honest pricing metadata matching `@peal/shared/Pricing` (flat monthly USD; no unbacked discount). */
export const marketingPricingMeta = {
  annualBillingEnabled: false,
  billingNote:
    "One monthly price per workspace, in US dollars, with unlimited teammates. Prices exclude any applicable tax. Self-hosting is free.",
  currency: "USD",
  popularTier: "agency" as const,
} as const;

export const marketingComparisonCategories: readonly {
  readonly icon: PealIconName;
  readonly id: MarketingComparisonCategoryId;
  readonly label: string;
  readonly title: string;
}[] = [
  {
    icon: "users",
    id: "workspace",
    label: "Accounts and team",
    title: "No charge per teammate",
  },
  {
    icon: "calendar",
    id: "publishing",
    label: "Publishing",
    title: "Every network on every plan",
  },
  {
    icon: "shieldCheck",
    id: "ads",
    label: "Ads",
    title: "Owner approval on every plan",
  },
  {
    icon: "bot",
    id: "automation",
    label: "Agents and developers",
    title: "MCP and the API are included",
  },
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
  { id: "self-host", label: "Self-hosting" },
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
