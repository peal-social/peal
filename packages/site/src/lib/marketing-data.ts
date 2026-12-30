import {
  formatInteger,
  formatUsdCents,
  monthlyPlanUsdCents,
  pealMediaUploadLimits,
  planRateCard,
  scaleAccountPricing,
  xApiCostCents,
} from "@peal/ui/marketing";
import type { MarketingComparisonCategoryId } from "@peal/ui/marketing";
import type { PealIconName } from "@peal/ui/tokens";

import { legalEntity } from "./legal-entity.ts";

/** A line break in a string puts the rest on a second, fainter line. */
export type ComparisonCellValue = boolean | string;

export interface ComparisonRow {
  readonly category: MarketingComparisonCategoryId;
  /** What Enterprise gets when it isn't the same as Scale. */
  readonly enterprise?: ComparisonCellValue;
  readonly feature: string;
  readonly values: readonly ComparisonCellValue[];
}

export interface FaqEntry {
  readonly answer: string;
  /** A page that says more. */
  readonly link?: { readonly href: string; readonly label: string };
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

/** How many Z3 SMT formal proof suites live under `packages/domain/prove/`. Checked in `site.test.ts`. */
export const z3ProofSuiteCount = 20;

/** How many TLA+ concurrency models live under `packages/server/tla/`. Checked in `site.test.ts`. */
export const tlaSpecCount = 9;

/** How many Tear concurrent worker models live under `packages/server/test/`. Checked in `site.test.ts`. */
export const tearModelCount = 9;

/** Has no price or checkout: the topics are what a customer can agree with us, not what is included. */
export const enterprisePlan = {
  badge: "For large teams",
  contactHref: `mailto:${legalEntity.email}?subject=Peal%20Enterprise`,
  contactLabel: "Contact us",
  description:
    "Everything in Scale, with a price we agree with you for your number of accounts and X posts.",
  name: "Enterprise",
  priceLabel: "Custom pricing",
  topics: [
    "A price for your accounts",
    "A higher X allowance",
    "Setting up single sign-on",
    "Running Peal yourselves",
  ],
} as const;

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

const uploadLimits = `${String(pealMediaUploadLimits.videoGb)} GB video\n${String(pealMediaUploadLimits.pdfMb)} MB PDF, ${String(pealMediaUploadLimits.imageMb)} MB image`;

const everyPlan = perPlan(() => true);

const xAppOnly = "With your own X app";

export const planComparisonRows: readonly ComparisonRow[] = [
  {
    category: "workspace",
    enterprise: "Custom",
    feature: "Connected social accounts",
    values: comparedTiers.map((tier) => {
      const plan = planRateCard[tier];

      if (plan.includedSocialAccounts === null) {
        return "Unlimited";
      }

      const included = formatInteger(plan.includedSocialAccounts);

      if (tier === "free") {
        return `${included}\n1 Free workspace per person`;
      }

      return plan.extraSocialAccountUsdCents === null
        ? included
        : `${included}\nthen ${formatUsdCents(plan.extraSocialAccountUsdCents)} each / mo (excl. tax)`;
    }),
  },
  {
    category: "workspace",
    feature: "Connected ad accounts",
    values: perPlan(() => "Up to 100 (don't count toward social limit)"),
  },
  {
    category: "workspace",
    feature: "Teammates",
    values: perPlan(() => "Unlimited"),
  },
  {
    category: "workspace",
    feature: "Owner, editor, and approver roles",
    values: everyPlan,
  },
  {
    category: "publishing",
    enterprise: "Custom",
    feature: "X posts per month",
    values: perPlan((plan) =>
      plan.includedMonthlyStandardXPosts === null ||
      plan.includedMonthlyStandardXPosts === 0
        ? xAppOnly
        : formatInteger(plan.includedMonthlyStandardXPosts)
    ),
  },
  {
    category: "publishing",
    feature: "Links in X posts",
    values: perPlan(() => xAppOnly),
  },
  {
    category: "publishing",
    feature: "Results for your X posts",
    values: perPlan((plan) =>
      plan.includedMonthlyStandardXPosts === null ||
      plan.includedMonthlyStandardXPosts === 0
        ? xAppOnly
        : true
    ),
  },
  {
    category: "publishing",
    feature: "Calendar and weekly queue",
    values: everyPlan,
  },
  {
    category: "publishing",
    feature: "Network rules checked as you write",
    values: everyPlan,
  },
  {
    category: "publishing",
    feature: "Largest file you can upload",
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
    values: everyPlan,
  },
  {
    category: "ads",
    feature: "Meta and Google Ads results",
    values: everyPlan,
  },
  {
    category: "ads",
    feature: "Ad changes, with owner approval and rollback",
    values: everyPlan,
  },
  {
    category: "ads",
    feature: "Daily and monthly spending limits",
    values: everyPlan,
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
  {
    category: "automation",
    feature: "Signed webhooks",
    values: everyPlan,
  },
];

const scaleColumn = comparedTiers.indexOf("scale");

/** The Enterprise cell of a row: the same as Scale, unless the row says otherwise. */
export const enterpriseCell = (row: ComparisonRow): ComparisonCellValue =>
  row.enterprise ?? row.values[scaleColumn] ?? false;

export const marketingFaqItems: readonly FaqEntry[] = [
  {
    answer:
      "LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, and Bluesky. You can also connect Meta Ads and Google Ads. Peal shows your post results and your ad results separately.",
    link: { href: "/docs/platforms", label: "See what each network accepts" },
    question: "Which networks does Peal work with?",
  },
  {
    answer:
      "Claude, Cursor, and Codex have setup steps in the app. Other clients can connect if they support MCP over Streamable HTTP. Give an agent its own API key to choose what it can do, from reading results to scheduling posts.",
    link: { href: "/docs/mcp", label: "Connect an agent" },
    question: "Which agents can I connect?",
  },
  {
    answer:
      "An agent can suggest a budget change, but only a signed-in workspace owner can approve it (any API key or MCP token gets 403 HumanSessionRequired). Peal refuses an approval that adds spend past the per-target daily cap or monthly ceiling you set for the ad account. These limits cover changes made through Peal, so they don't stop spend you start in Ads Manager.",
    link: { href: "/docs/guides/ads", label: "How ad approvals work" },
    question: "Can an agent spend my ad budget?",
  },
  {
    answer: `No. You pay per workspace and invite as many people as you like. Plans run from ${formatUsdCents(planRateCard.free.monthlyPriceUsdCents)} to ${formatUsdCents(planRateCard.scale.monthlyPriceUsdCents)} a month (+ applicable tax). They differ in the number of social accounts and X posts.`,
    link: { href: "/docs/plans-and-limits", label: "Plans and limits" },
    question: "Do you charge per teammate?",
  },
  {
    answer: `Scale covers ${formatInteger(scaleAccountPricing.includedSocialAccounts)}. After that, each account costs ${formatUsdCents(scaleAccountPricing.extraSocialAccountUsdCents)} a month (excl. tax), prorated when you connect or disconnect it. With 500 accounts you pay ${formatUsdCents(monthlyPlanUsdCents("scale", 500))} a month (+ applicable tax).`,
    question: `What if I need more than ${formatInteger(scaleAccountPricing.includedSocialAccounts)} accounts?`,
  },
  {
    answer:
      "Yes. Enterprise has everything in Scale, with a price we agree with you for your number of accounts and X posts. Single sign-on, directory sync, and the audit log are already on every plan, so you don't need Enterprise to get them.",
    link: { href: "/enterprise", label: "Peal for Enterprise" },
    question: "Do you have an Enterprise plan?",
  },
  {
    answer: `X charges about $${(xApiCostCents.linkPost / 100).toFixed(2)} for each post with a link, and about $${(xApiCostCents.standardPost / 100).toFixed(3)} for one without. To keep one flat price, Peal Cloud blocks links on X. The composer can remove the link for X and keep it on your other networks. Links work if you use your own X app or host Peal yourself.`,
    link: {
      href: "/docs/guides/x-links-and-costs",
      label: "X links and costs",
    },
    question: "Why can't I put links in X posts?",
  },
  {
    answer:
      "Yes. Both work from a private link, without a Peal login. On a review link, clients approve each post or ask for changes. Their answer doesn't approve or schedule the post, so your team still does that. On a connect link, they sign in to the network and add their account to your workspace.",
    link: {
      href: "/docs/guides/client-connect-links",
      label: "Client connect links",
    },
    question: "Can clients review posts and connect their accounts?",
  },
  {
    answer:
      "Yes. Peal is open source under AGPL-3.0 and runs with Docker Compose as two containers, the app and a PostgreSQL database. It's free, with no limits on accounts or teammates. You need your own developer app for each network except Bluesky, and S3-compatible storage for media.",
    link: { href: "/docs/self-hosting", label: "Self-hosting guide" },
    question: "Can I host Peal myself?",
  },
  {
    answer:
      "The app, the API, and the database run on Scaleway. Uploaded media is stored with Cloudflare, in its European Union jurisdiction. The data processing agreement lists every provider and where it works.",
    link: { href: "/legal/dpa", label: "Data processing agreement" },
    question: "Where is Peal Cloud hosted?",
  },
  {
    answer:
      "Prices are in US dollars, before tax, and billed monthly. Stripe is the seller of record. It works out any sales tax or VAT from your billing address and shows the total before you pay. Businesses can enter a tax ID at checkout.",
    link: { href: "/docs/guides/billing", label: "Billing guide" },
    question: "How do currency and tax work?",
  },
  {
    answer:
      "Yes, in Settings > Billing. Your plan runs until the end of the month you paid for, then the workspace moves to Free and keeps its posts. Accounts over the Free limit are paused, not disconnected. If you switch plans, the new plan and the price difference both apply at once.",
    question: "Can I change or cancel my plan?",
  },
  {
    answer:
      "Consumers can withdraw within 14 days of buying a plan and get a full refund. This doesn't cover purchases made with a business tax ID.",
    link: { href: "/legal/terms-of-service", label: "Terms of service" },
    question: "Can I get a refund?",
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
    meta: "Last updated: December 30, 2026",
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
    meta: "Last updated: December 30, 2026",
    title: "Cookie policy",
  },
  {
    href: "/legal/security",
    icon: "lock",
    meta: "AGPL-3.0-only and Apache-2.0",
    title: "Security and licensing",
  },
];
