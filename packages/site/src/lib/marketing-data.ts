import {
  formatInteger,
  formatUsdCents,
  monthlyPlanUsdCents,
  pealMediaUploadLimits,
  planRateCard,
  scaleAccountPricing,
} from "@peal/ui/marketing";
import type { PealIconName } from "@peal/ui/tokens";

type ComparisonCellValue = boolean | string;

export interface ComparisonRow {
  readonly category?: "workspace" | "publishing" | "ads" | "automation";
  readonly feature: string;
  readonly values: readonly ComparisonCellValue[];
}

export interface FaqEntry {
  readonly answer: string;
  readonly question: string;
}

export interface LegalHubItem {
  readonly href: string;
  readonly icon: PealIconName;
  readonly meta: string;
  readonly title: string;
}

/** How many tools the MCP server gives an agent. `site.test.ts` checks it against `pealMcpExpose`. */
export const mcpToolCount = 18;

const comparedTiers = ["free", "pro", "agency", "scale", "selfHosted"] as const;

type ComparedPlan = (typeof planRateCard)[(typeof comparedTiers)[number]];

export const planComparisonColumns = [
  "Free",
  "Pro",
  "Agency",
  "Scale",
  "Self-hosted",
] as const;

const perPlan = (
  value: (plan: ComparedPlan) => ComparisonCellValue
): readonly ComparisonCellValue[] =>
  comparedTiers.map((tier) => value(planRateCard[tier]));

const uploadLimits = `${String(pealMediaUploadLimits.imageMb)} MB / ${String(pealMediaUploadLimits.pdfMb)} MB / ${String(pealMediaUploadLimits.videoGb)} GB`;

export const planComparisonRows: readonly ComparisonRow[] = [
  {
    category: "workspace",
    feature: "Connected social accounts",
    values: comparedTiers.map((tier) => {
      const plan = planRateCard[tier];

      if (plan.includedSocialAccounts === null) {
        return "Unlimited";
      }

      const included = formatInteger(plan.includedSocialAccounts);

      if (tier === "free") {
        return `${included} (1 Free workspace per person)`;
      }

      return plan.extraSocialAccountUsdCents === null
        ? included
        : `${included}, then ${formatUsdCents(plan.extraSocialAccountUsdCents)} each (excl. tax)`;
    }),
  },
  {
    category: "workspace",
    feature: "Teammates",
    values: perPlan(() => "Unlimited"),
  },
  {
    category: "publishing",
    feature: "X posts per month",
    values: perPlan((plan) =>
      plan.includedMonthlyStandardXPosts === null ||
      plan.includedMonthlyStandardXPosts === 0
        ? "With your own X app"
        : formatInteger(plan.includedMonthlyStandardXPosts)
    ),
  },
  {
    category: "publishing",
    feature: "Checks for all eight networks as you write",
    values: perPlan(() => true),
  },
  {
    category: "publishing",
    feature: "Largest image / PDF / video",
    values: perPlan(() => uploadLimits),
  },
  {
    category: "workspace",
    feature: "Links for clients to review posts",
    values: perPlan((plan) => plan.unlimitedWeeklyReviewLinks),
  },
  {
    category: "workspace",
    feature: "Links for clients to connect their accounts",
    values: perPlan(() => true),
  },
  {
    category: "ads",
    feature: "Meta and Google Ads results",
    values: perPlan(() => true),
  },
  {
    category: "ads",
    feature: "Ad changes, with owner approval and rollback",
    values: perPlan(() => true),
  },
  {
    category: "automation",
    feature: "MCP server for your agents",
    values: perPlan((plan) => plan.mcpAndApiIncluded),
  },
  {
    category: "automation",
    feature: "API, SDKs, and command line",
    values: perPlan((plan) => plan.mcpAndApiIncluded),
  },
];

export const marketingFaqItems: readonly FaqEntry[] = [
  {
    answer:
      "LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, and Bluesky. You can also connect Meta Ads and Google Ads. Their results stay separate from the numbers for your posts.",
    question: "Which networks does Peal work with?",
  },
  {
    answer:
      "Any app that supports MCP, including Claude, Codex, Cursor, Grok Bot, and Muse. Every plan includes the MCP server. You choose what each agent can do, from reading reports to scheduling posts.",
    question: "Which agents can I connect?",
  },
  {
    answer:
      "No. An agent can suggest a change, but only a workspace owner who is signed in to Peal can approve it. Peal also refuses any change that goes past the daily or monthly limit you set for that ad account.",
    question: "Can an agent spend my ad budget?",
  },
  {
    answer: `No. You pay per workspace and invite as many people as you like. Plans run from ${formatUsdCents(planRateCard.free.monthlyPriceUsdCents)} to ${formatUsdCents(planRateCard.scale.monthlyPriceUsdCents)} a month (+ applicable tax). Every plan has every feature: only the number of accounts and X posts changes.`,
    question: "Do you charge per teammate?",
  },
  {
    answer: `The Scale plan covers ${formatInteger(scaleAccountPricing.includedSocialAccounts)}. After that, each connected account costs ${formatUsdCents(scaleAccountPricing.extraSocialAccountUsdCents)} a month (excl. tax), prorated when you connect or disconnect it. With 500 accounts you pay ${formatUsdCents(monthlyPlanUsdCents("scale", 500))} a month (+ applicable tax).`,
    question: `What if I need more than ${formatInteger(scaleAccountPricing.includedSocialAccounts)} accounts?`,
  },
  {
    answer:
      "X charges $0.20 for every post with a link sent through its API, and $0.015 for one without. To keep plans at a flat price, Peal Cloud blocks links on X. You can remove the link for X in one click and keep it on the other networks. If you want links on X, use your own X app or self-host Peal. The Free plan has no X posts, so you'll need a paid plan or your own X app to post there.",
    question: "Why can't I put links in X posts?",
  },
  {
    answer:
      "Yes. Peal is open source under AGPL-3.0 and runs with Docker Compose as two containers: the app and a PostgreSQL database. It's free, with no limits on accounts or teammates. You register your own app with each network you want to use.",
    question: "Can I host Peal myself?",
  },
  {
    answer:
      "Yes. Send a client review link (/review/:token) so clients can approve posts or request changes from their phone with no account to create. Client connect links (/connect/:token) let them connect their social accounts directly to your workspace, and every plan includes them.",
    question: "Can clients review posts or connect accounts without a login?",
  },
  {
    answer:
      "Yes. Peal includes Zapier, Make, and n8n integrations alongside its REST API, webhooks, CLI, and TypeScript and Python SDKs. Peal Cloud runs in the European Union (Scaleway in France and Cloudflare EU R2 storage) with an automatic GDPR Article 28 Data Processing Agreement.",
    question:
      "Does Peal work with Zapier, Make, and n8n, and where is it hosted?",
  },
  {
    answer:
      "Peal Cloud plans are priced in US dollars and billed monthly through Stripe Managed Payments (Link), which calculates applicable sales tax or VAT from your billing address and shows the tax-inclusive total before you pay. Business buyers can enter a tax ID at checkout, and buyers outside the US can switch checkout to USD to avoid currency conversion fees.",
    question: "How are currency, sales tax, and VAT handled?",
  },
  {
    answer:
      "Yes. Upgrades apply immediately with Stripe charging only the prorated difference for the current billing period. You can cancel any paid plan in Settings > Billing so it stops renewing at the end of the paid period and moves to Free without deleting your posts or drafts. Consumer subscribers also have a 14-day right of withdrawal directly in Settings > Billing for a full refund.",
    question: "Can I upgrade, cancel, or withdraw from a paid plan?",
  },
];

export const legalHubItems: readonly LegalHubItem[] = [
  {
    href: "/legal/legal-notice",
    icon: "building2",
    meta: "Publisher, hosting, and mediation",
    title: "Legal notice",
  },
  {
    href: "/legal/privacy-policy",
    icon: "shieldCheck",
    meta: "Last updated: December 28, 2026",
    title: "Privacy policy",
  },
  {
    href: "/legal/terms-of-service",
    icon: "fileText",
    meta: "Last updated: December 25, 2026",
    title: "Terms of service",
  },
  {
    href: "/legal/dpa",
    icon: "scrollText",
    meta: "GDPR Article 28 processor terms",
    title: "Data processing agreement",
  },
  {
    href: "/legal/data-deletion",
    icon: "shield",
    meta: "Remove your account and platform data",
    title: "Data deletion",
  },
  {
    href: "/legal/cookie-policy",
    icon: "sliders",
    meta: "Last updated: December 28, 2026",
    title: "Cookie policy",
  },
  {
    href: "/legal/security",
    icon: "lock",
    meta: "AGPL-3.0-only and Apache-2.0",
    title: "Security and licensing",
  },
];
