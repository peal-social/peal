import type { APIRoute, GetStaticPaths } from "astro";

import {
  consumerMediator,
  hostingProviders,
  legalEntity,
} from "../../lib/legal-entity.ts";
import { legalHubItems } from "../../lib/marketing-data.ts";
import { SITE_ORIGIN } from "../../lib/site-content.ts";
import { markdownResponse } from "../../lib/text-response.ts";

interface LegalSummaryDoc {
  readonly description: string;
  readonly effectiveDate: string;
  readonly highlights: readonly string[];
  readonly lastUpdated: string;
  readonly title: string;
}

const LEGAL_SUMMARIES = new Map<string, LegalSummaryDoc>([
  [
    "cookie-policy",
    {
      description:
        "Cookies, browser storage, and analytics used across peal.social, app.peal.social, and api.peal.social.",
      effectiveDate: "December 15, 2026",
      highlights: [
        "`peal.social` sets no cookies on arrival; it stores only local UI preferences unless you accept website analytics or open the Crisp support chat.",
        "`api.peal.social` sets strictly necessary `HttpOnly`, `Secure`, `SameSite=Lax` cookies for Better Auth sessions, OAuth/SAML state, 2FA, and social or ad account connections.",
        "Website analytics are opt-in (re-asked after 180 days) with advertising features and session recording disabled. App analytics (PostHog EU) are opt-in, mask all on-screen text and inputs, and leave out images and videos.",
        "Crisp support chat loads only when opened or when an existing conversation cookie is present (180-day cookie lifetime). Peal uses no advertising trackers.",
      ],
      lastUpdated: "December 30, 2026",
      title: "Cookie Policy",
    },
  ],
  [
    "data-deletion",
    {
      description:
        "How to disconnect Facebook, Instagram, Threads, Meta Ads, YouTube, Google Ads, TikTok, TikTok Ads, LinkedIn, X, X Ads, Bluesky, and other connected accounts or request full deletion of your data from Peal.",
      effectiveDate: "December 19, 2026",
      highlights: [
        "Disconnect individual social or ad accounts in `app.peal.social` under Workspace Settings -> Connections: Peal deletes stored tokens, stops publishing and syncing, and purges synced organic and ad analytics within an hour.",
        `Delete an entire workspace or account from Peal settings, or email \`${legalEntity.privacyEmail}\` for deletion requests.`,
        "Includes upstream revocation instructions for Meta (Facebook, Instagram, Threads), Google (`https://myaccount.google.com/permissions`), TikTok, LinkedIn, X, Bluesky (`https://bsky.app/settings/app-passwords`), and GitHub.",
        "Meta data deletion callback confirmation codes can be checked on the canonical HTML page.",
      ],
      lastUpdated: "December 25, 2026",
      title: "User Data Deletion Instructions",
    },
  ],
  [
    "dpa",
    {
      description:
        "GDPR Article 28 Data Processing Agreement governing Peal Cloud business workspaces, sub-processors, international transfers, and technical and organizational security measures.",
      effectiveDate: "December 25, 2026",
      highlights: [
        `Applies automatically under GDPR Article 28 to every business, agency, or organization workspace on Peal Cloud; countersigned PDF copies are available via \`${legalEntity.legalEmail}\`.`,
        "Peal processes Customer Personal Data strictly on documented instructions, never sells it, never pools or benchmarks workspace data across customers, and never trains AI models on it.",
        "Security measures (GDPR Article 32): AES-256-GCM encryption for tokens and secrets, and `HumanSessionRequired` ad-spend gate.",
        "Two sets of backups: PlanetScale backs up the full PostgreSQL database every 12 hours (2-day retention, with point-in-time recovery, in AWS Frankfurt, synced analytics included), and Peal stores a separate `age`-encrypted export every 6 hours in Cloudflare R2 EU (5-day retention, 4-day immutable object lock, synced analytics excluded).",
        `Sub-processors include ${hostingProviders.planetscale.name} (PostgreSQL database, AWS Frankfurt \`eu-central-1\`) and ${hostingProviders.cloudflare.name} (Cloudflare Containers in the EU jurisdiction, EU R2 storage, global edge network). Scaleway SAS stays listed until the old database and its backups there are erased, within 48 hours of the move. Peal emails workspace owners at least 30 days before it adds or replaces one.`,
        "Personal data breach notification without undue delay (targeting within 48 hours) to support the Controller's 72-hour GDPR Article 33 obligation.",
        "International transfers rely on the EU-U.S. Data Privacy Framework for certified recipients, or on EU Standard Contractual Clauses (Implementing Decision (EU) 2021/914). Self-hosted deployments keep all data on the operator's own infrastructure.",
      ],
      lastUpdated: "December 25, 2026",
      title: "Data Processing Agreement",
    },
  ],
  [
    "legal-notice",
    {
      description:
        "Who publishes and hosts peal.social and the Peal app, Digital Services Act contact points, and consumer mediation details.",
      effectiveDate: "December 22, 2026",
      highlights: [
        "Published under Article 1-1 of French law no. 2004-575 of 21 June 2004 covering `peal.social`, `app.peal.social`, `api.peal.social`, `media.peal.social`, and `status.peal.social`.",
        `Director of publication: ${legalEntity.director}, ${legalEntity.directorRole}. Share capital: ${legalEntity.shareCapital}. Activity code: ${legalEntity.activityCode} (${legalEntity.activityLabel}).`,
        `Hosting: ${hostingProviders.cloudflare.name} (app, API, website, and media delivery; EU jurisdiction for the app and API servers, media, and encrypted backups), ${hostingProviders.planetscale.name} (database, in Frankfurt, Germany), and ${hostingProviders.hetzner.name} (Germany — status.peal.social).`,
        `Digital Services Act (Regulation (EU) 2022/2065) Articles 11, 12, and 16 contact point: \`${legalEntity.legalEmail}\` (French and English).`,
        `Consumer mediation: ${consumerMediator.name} (membership ${consumerMediator.membership}, ${consumerMediator.url}, \`${consumerMediator.email}\`).`,
      ],
      lastUpdated: "December 25, 2026",
      title: "Legal Notice",
    },
  ],
  [
    "privacy-policy",
    {
      description:
        "How Peal collects, encrypts, uses, and retains personal and workspace data across the Peal application, peal.social, and Peal Cloud, including Google and YouTube API Services disclosures.",
      effectiveDate: "December 15, 2026",
      highlights: [
        `${legalEntity.name} acts as data controller for Peal Cloud accounts, billing, website, support, and security, and as a GDPR Article 28 processor for business workspace content (see ${SITE_ORIGIN}/legal/dpa). Self-hosted operators are independent controllers.`,
        "Documents OAuth scopes and data limits for Google and YouTube API Services (including Limited Use requirements; `youtube.force-ssl` is omitted by default on Peal Cloud unless `YOUTUBE_FIRST_COMMENT_ENABLED=true`), Meta (Facebook, Instagram, Threads, Meta Ads), TikTok and TikTok Ads, LinkedIn, X and X Ads, Bluesky, and GitHub Sign-In.",
        "OAuth tokens and secrets are encrypted with AES-256-GCM.",
        "PlanetScale backs up the full PostgreSQL database every 12 hours (2-day retention, with point-in-time recovery, in AWS Frankfurt, synced analytics included), and Peal stores a separate `age`-encrypted export every 6 hours in Cloudflare R2 EU (5-day retention, 4-day immutable object lock, synced analytics excluded).",
        "Synced post analytics are kept for up to 27 days for YouTube and X, and up to 90 days for other networks.",
        "Covers GDPR, French Data Protection Act (Article 85), UK GDPR/ICO, and CCPA/CPRA rights; Peal does not sell personal information or pool connected account data across workspaces.",
      ],
      lastUpdated: "December 30, 2026",
      title: "Privacy Policy",
    },
  ],
  [
    "security",
    {
      description:
        "Peal's security boundaries, HumanSessionRequired ad-spend protection, credential encryption, data breach notification, and AGPL-3.0-only / Apache-2.0 license model.",
      effectiveDate: "December 15, 2026",
      highlights: [
        "Role- and scope-checked workspace isolation on every API and MCP request; data from connected social and ad accounts is never pooled across customers.",
        "`HumanSessionRequired` gate: live Meta Ads, Google Ads, TikTok Ads, and X Ads spend mutations (as well as unapproved YouTube and TikTok Direct Post scheduling) require an active human browser session and cannot be executed by API keys or MCP tools alone.",
        "AES-256-GCM encryption (random 96-bit nonce per secret, key derived from `PEAL_ENCRYPTION_KEY`) for OAuth tokens, X app secrets, and webhook signing secrets.",
        "Two sets of backups, both in the European Union: PlanetScale backs up the full PostgreSQL database every 12 hours (2-day retention, with point-in-time recovery, in AWS Frankfurt, synced analytics included), and Peal stores a separate `age`-encrypted export every 6 hours in Cloudflare R2 EU (5-day retention, 4-day immutable object lock, synced analytics excluded).",
        "GDPR Articles 33 and 34 breach assessment and CNIL notification within 72 hours where Peal acts as controller.",
        "Dual open-source licensing: `AGPL-3.0-only` for core packages (server, domain, web app, UI, `@peal-social/cli`, site) and `Apache-2.0` for `@peal/shared`, `@peal-social/skills`, `packages/sdk/fern/custom`, and the external TypeScript and Python SDKs.",
        "Report vulnerabilities privately at https://github.com/peal-social/peal/security/advisories/new or `security@peal.social`.",
      ],
      lastUpdated: "December 25, 2026",
      title: "Security & Licensing",
    },
  ],
  [
    "terms-of-service",
    {
      description:
        "Terms governing the Peal application, Peal Cloud subscriptions, API/MCP usage, connected platform compliance, YouTube API Services terms, EU Data Act switching, and open-source licensing.",
      effectiveDate: "December 15, 2026",
      highlights: [
        "Governs `peal.social`, `app.peal.social`, and `api.peal.social` (Peal Cloud). Self-hosted deployments are governed by their open-source license (`AGPL-3.0-only`).",
        "Monthly USD plans ($0 Free, $29 Pro, $49 Agency, $99 Scale), prices exclude any applicable tax, with unlimited teammates per workspace. Sold through Link, LLC (a Stripe company) is the merchant of record.",
        "Cancel anytime in-app; 14-day right of withdrawal for EU consumers with full refund and an in-app withdrawal function.",
        "EU Data Act (Regulation (EU) 2023/2854) switching and portability with $0 switching, export, or data-egress fees.",
        "Dual open-source licensing: `AGPL-3.0-only` for core packages and `Apache-2.0` for `@peal/shared`, `@peal-social/skills`, `packages/sdk/fern/custom`, and external TypeScript and Python SDKs.",
        `Consumer mediation: ${consumerMediator.name} (${consumerMediator.url}).`,
      ],
      lastUpdated: "December 25, 2026",
      title: "Terms of Service",
    },
  ],
]);

interface LegalMarkdownProps {
  readonly doc: LegalSummaryDoc;
  readonly slug: string;
}

export const getStaticPaths: GetStaticPaths = () =>
  legalHubItems.map((item) => {
    const slug = item.href.replace(/^\/legal\//u, "");
    const doc = LEGAL_SUMMARIES.get(slug);

    if (doc === undefined) {
      throw new Error(`Missing legal markdown summary for ${item.href}`);
    }

    return {
      params: { slug },
      props: { doc, slug },
    };
  });

export const GET: APIRoute<LegalMarkdownProps> = ({ props }) => {
  const { doc, slug } = props;
  const canonicalUrl = `${SITE_ORIGIN}/legal/${slug}`;

  return markdownResponse(
    [
      `> Documentation Index: ${SITE_ORIGIN}/llms.txt`,
      `> Canonical URL: ${canonicalUrl}`,
      `> Effective: ${doc.effectiveDate} · Last updated: ${doc.lastUpdated}`,
      "",
      `# ${doc.title}`,
      "",
      `> ${doc.description}`,
      "",
      `This Markdown file is a concise summary for agents. Read the authoritative full legal text at ${canonicalUrl}.`,
      "",
      "## Key points",
      "",
      ...doc.highlights.map((point) => `- ${point}`),
      "",
      "## Operator identity",
      "",
      `- **Operator:** ${legalEntity.name} (${legalEntity.legalForm}; *${legalEntity.legalFormFrench}*)`,
      `- **Registered office:** ${legalEntity.registeredOffice}`,
      `- **Registry:** RCS ${legalEntity.registry} · SIREN ${legalEntity.siren} · SIRET ${legalEntity.siret} · VAT ${legalEntity.vatNumber}`,
      `- **Contact:** ${legalEntity.email} · Legal: ${legalEntity.legalEmail} · Privacy: ${legalEntity.privacyEmail} · Phone: ${legalEntity.phone}`,
      "",
    ].join("\n")
  );
};
