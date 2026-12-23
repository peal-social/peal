import { pealMediaUploadLimits, planRateCard } from "@peal/ui/marketing";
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

export const planComparisonColumns = [
  "Free",
  "Pro",
  "Agency",
  "Scale",
  "Self-Hosted",
] as const;

const xPostsCell = (included: number | null): string =>
  included === 0
    ? "0 (BYO X App)"
    : String(included ?? "Unlimited (BYO X App)");

export const planComparisonRows: readonly ComparisonRow[] = [
  {
    category: "workspace",
    feature: "Connected social accounts",
    values: [
      String(planRateCard.free.maxSocialAccounts ?? 0),
      String(planRateCard.pro.maxSocialAccounts ?? 0),
      String(planRateCard.agency.maxSocialAccounts ?? 0),
      String(planRateCard.scale.maxSocialAccounts ?? 0),
      "Unlimited",
    ],
  },
  {
    category: "workspace",
    feature: "Team members (per-seat fee)",
    values: [
      "Unlimited ($0)",
      "Unlimited ($0)",
      "Unlimited ($0)",
      "Unlimited ($0)",
      "Unlimited ($0)",
    ],
  },
  {
    category: "publishing",
    feature: "8-network pre-flight validator",
    values: [true, true, true, true, true],
  },
  {
    category: "publishing",
    feature: "Included monthly standard X posts",
    values: [
      xPostsCell(planRateCard.free.includedMonthlyStandardXPosts),
      xPostsCell(planRateCard.pro.includedMonthlyStandardXPosts),
      xPostsCell(planRateCard.agency.includedMonthlyStandardXPosts),
      xPostsCell(planRateCard.scale.includedMonthlyStandardXPosts),
      xPostsCell(planRateCard.selfHosted.includedMonthlyStandardXPosts),
    ],
  },
  {
    category: "ads",
    feature: "Read-only Meta & Google Ads telemetry",
    values: [true, true, true, true, true],
  },
  {
    category: "ads",
    feature: "Human-approved Ads Change Sheets & rollback",
    values: [
      planRateCard.free.adsWriteApprovalEnabled,
      planRateCard.pro.adsWriteApprovalEnabled,
      planRateCard.agency.adsWriteApprovalEnabled,
      planRateCard.scale.adsWriteApprovalEnabled,
      planRateCard.selfHosted.adsWriteApprovalEnabled,
    ],
  },
  {
    category: "workspace",
    feature: "Zero-login /review/:token & /connect/:token links",
    values: [
      planRateCard.free.unlimitedWeeklyReviewLinks,
      planRateCard.pro.unlimitedWeeklyReviewLinks,
      planRateCard.agency.unlimitedWeeklyReviewLinks,
      planRateCard.scale.unlimitedWeeklyReviewLinks,
      planRateCard.selfHosted.unlimitedWeeklyReviewLinks,
    ],
  },
  {
    category: "automation",
    feature: "Remote MCP server (17 tools) & Agent Skill",
    values: [true, true, true, true, true],
  },
  {
    category: "automation",
    feature: "HTTP OpenAPI + Apache-2.0 TypeScript & Python SDKs",
    values: [true, true, true, true, true],
  },
  {
    category: "publishing",
    feature: "Zero-recompression media uploads",
    values: [
      `${String(pealMediaUploadLimits.imageMb)} MB / ${String(pealMediaUploadLimits.pdfMb)} MB / ${String(pealMediaUploadLimits.videoGb)} GB`,
      `${String(pealMediaUploadLimits.imageMb)} MB / ${String(pealMediaUploadLimits.pdfMb)} MB / ${String(pealMediaUploadLimits.videoGb)} GB`,
      `${String(pealMediaUploadLimits.imageMb)} MB / ${String(pealMediaUploadLimits.pdfMb)} MB / ${String(pealMediaUploadLimits.videoGb)} GB`,
      `${String(pealMediaUploadLimits.imageMb)} MB / ${String(pealMediaUploadLimits.pdfMb)} MB / ${String(pealMediaUploadLimits.videoGb)} GB`,
      `${String(pealMediaUploadLimits.imageMb)} MB / ${String(pealMediaUploadLimits.pdfMb)} MB / ${String(pealMediaUploadLimits.videoGb)} GB`,
    ],
  },
];

export const marketingFaqItems: readonly FaqEntry[] = [
  {
    answer:
      "Peal connects 8 social networks (LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, and Bluesky) alongside read-only-by-default Meta Ads and Google Ads API v26 campaigns in one open-source control plane.",
    question: "Which social networks and ad platforms does Peal support?",
  },
  {
    answer:
      "No. Peal structurally enforces HumanSessionRequired on all live Meta and Google Ads mutations. AI agents via Remote MCP, CLI, or SDK can inspect telemetry and propose a typed Change Sheet, but a human owner must approve, verify read-back, or trigger 1-click rollback.",
    question: "Can an AI agent spend ad budget without human approval?",
  },
  {
    answer:
      "Peal Cloud plans are flat USD per workspace ($0/mo Free, $29/mo Pro, $49/mo Agency, $99/mo Scale) with unlimited team seats and zero per-user surcharges. Every tier includes Remote MCP, HTTP API, CLI, and Apache-2.0 SDKs.",
    question: "Are there per-seat fees or surprise add-ons?",
  },
  {
    answer:
      "Run Peal on your own VPS with 2 Docker containers (peal + postgres:18) under AGPL-3.0-only. Self-hosted installs include unlimited connected accounts, BYO X App credentials, and zero billing locks.",
    question: "How does self-hosting with Docker work?",
  },
  {
    answer:
      "X charges for every API post: $0.015 for a standard post and $0.20 for one with a link. Paid Peal Cloud plans include a monthly number of standard X posts and block links, which you can remove for X in one click. The Free plan includes no X posts. On any plan, you can bring your own X App or self-host to post to X with links.",
    question: "Why does Peal pre-flight warn on X links?",
  },
];

export const legalHubItems: readonly LegalHubItem[] = [
  {
    href: "/legal/legal-notice",
    icon: "building2",
    meta: "Publisher, hosting & mediation",
    title: "Legal Notice",
  },
  {
    href: "/legal/privacy-policy",
    icon: "shieldCheck",
    meta: "Last Updated: December 23, 2026",
    title: "Privacy Policy",
  },
  {
    href: "/legal/terms-of-service",
    icon: "fileText",
    meta: "Last Updated: December 23, 2026",
    title: "Terms of Service",
  },
  {
    href: "/legal/data-deletion",
    icon: "shield",
    meta: "Platform revocation & account erasure",
    title: "Data Deletion",
  },
  {
    href: "/legal/cookie-policy",
    icon: "sliders",
    meta: "Last Updated: December 22, 2026",
    title: "Cookie Policy",
  },
  {
    href: "/legal/security",
    icon: "lock",
    meta: "AGPL-3.0-only & Apache-2.0",
    title: "Security & Licensing",
  },
];
