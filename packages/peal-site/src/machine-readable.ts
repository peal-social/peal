import {
  defaultApiRequestsPerMinute,
  freeAccountsOf,
  pricingExamples,
  rateCard,
} from "peal-contract/rate-card";
import { siteEntries } from "peal-ui/lib/site/platforms";
import type { PlatformGroup } from "peal-ui/lib/site/platforms";

import { skillDocument, skillsRoot } from "./agent-skills.ts";
import { faqGroups } from "./faq.ts";
import { platformCount } from "./home.ts";
import { defaultLocale, locales } from "./i18n/locales.ts";
import type { Locale } from "./i18n/locales.ts";
import { messages } from "./i18n/messages.ts";
import { landingPageData, landingSlugs } from "./landing-pages.ts";
import { legalDocuments } from "./legal.ts";
import { platformProfiles, platformSlugs } from "./platform-pages.ts";
import { platformSpecsMarkdown } from "./platform-specs.ts";
import { pricingFaq, pricingSummary } from "./pricing-schema.ts";
import { pricingPage } from "./pricing.ts";

// Build-time machine-readable documents for peal.social: sitemap.xml,
// llms.txt, llms-full.txt, Markdown mirrors (/index.md, /pricing.md,
// /agents.md), and RFC 9727 /.well-known/api-catalog. Every price, free
// allowance, worked example, rate limit, and platform list is derived
// directly from peal-contract and pricing.ts so facts never drift from code.

export const defaultSiteOrigin = "https://peal.social";
export const defaultDocsOrigin = "https://docs.peal.social";
export const defaultAppOrigin = "https://app.peal.social";
export const defaultStatusOrigin = "https://status.peal.social";

export const siteOriginOf = (site: URL | undefined): string =>
  (site?.origin ?? defaultSiteOrigin).replace(/\/+$/u, "");

export const absoluteUrl = (origin: string, pathname: string): string => {
  const cleanOrigin = origin.replace(/\/+$/u, "");
  const cleanPath = pathname.startsWith("/") ? pathname : `/${pathname}`;

  return `${cleanOrigin}${cleanPath}`;
};

export interface ChangelogHeadline {
  readonly date: string;
  readonly slug: string;
  readonly summary: string;
  readonly title: string;
}

export interface SitemapRoute {
  readonly lastmod?: string | undefined;
  readonly localized?: boolean | undefined;
  readonly path: string;
}

const xmlEscape = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

const localePath = (locale: Locale, routePath: string): string => {
  const trimmed = routePath.replaceAll(/^\/+|\/+$/gu, "");

  if (locale === defaultLocale) {
    return trimmed === "" ? "/" : `/${trimmed}/`;
  }

  return trimmed === "" ? `/${locale}/` : `/${locale}/${trimmed}/`;
};

/** Generates a standards-compliant sitemap.xml with hreflang alternates. */
export const sitemapXml = (
  origin: string,
  routes: readonly SitemapRoute[]
): string => {
  const entries = routes.flatMap((route) => {
    const routeLocales: readonly Locale[] =
      route.localized === false ? [defaultLocale] : locales;

    return routeLocales.map((locale) => {
      const loc = absoluteUrl(origin, localePath(locale, route.path));

      const alternates =
        route.localized === false
          ? []
          : [
              ...locales.map(
                (code) =>
                  `    <xhtml:link rel="alternate" hreflang="${code}" href="${xmlEscape(absoluteUrl(origin, localePath(code, route.path)))}" />`
              ),
              `    <xhtml:link rel="alternate" hreflang="x-default" href="${xmlEscape(absoluteUrl(origin, localePath(defaultLocale, route.path)))}" />`,
            ];

      const lines = [
        "  <url>",
        `    <loc>${xmlEscape(loc)}</loc>`,
        ...(route.lastmod === undefined
          ? []
          : [`    <lastmod>${xmlEscape(route.lastmod)}</lastmod>`]),
        ...alternates,
        "  </url>",
      ];

      return lines.join("\n");
    });
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...entries,
    "</urlset>",
    "",
  ].join("\n");
};

/** Default static routes published by peal-site. */
export const siteSitemapRoutes = (
  latestChangelogDate?: string,
  legalDatesByDocument?: Readonly<Record<string, string | undefined>>
): readonly SitemapRoute[] => [
  { lastmod: latestChangelogDate, path: "" },
  { lastmod: latestChangelogDate, path: "pricing" },
  { lastmod: latestChangelogDate, path: "platforms" },
  { lastmod: latestChangelogDate, path: "platform-specs" },
  ...landingSlugs.map((slug) => ({
    lastmod: latestChangelogDate,
    path: slug,
  })),
  ...platformSlugs.map((slug) => ({
    lastmod: latestChangelogDate,
    path: `platforms/${slug}`,
  })),
  { lastmod: latestChangelogDate, path: "changelog" },
  { lastmod: latestChangelogDate, path: "legal" },
  ...legalDocuments.map((document) => ({
    lastmod: legalDatesByDocument?.[document],
    path: document,
  })),
];

const groupNames = (group: PlatformGroup): readonly string[] =>
  siteEntries
    .filter((entry) => entry.group === group)
    .map((entry) => entry.name);

const formatList = (items: readonly string[]): string => items.join(", ");

const pricedExamplesTable = (): string => {
  const t = messages("en").pricing;
  const page = pricingPage("en", t);

  const rows = page.examples.map((example, index) => {
    const count = pricingExamples.fullMonths[index] ?? 0;
    const excl = example.price === null ? "$0 (Free)" : example.price.excluded;
    const incl = example.price === null ? "$0 (Free)" : example.price.included;

    const avg =
      count === 0 || example.price === null
        ? "$0.00"
        : `$${(Number(example.price.excluded.replaceAll(/[^0-9.]/gu, "")) / count).toFixed(2)}`;

    return `| ${example.accounts} | ${excl} | ${incl} | ${avg} |`;
  });

  return [
    "| Connected accounts (full month) | Monthly bill (excl. VAT) | Monthly bill (incl. 20% French VAT) | Effective avg / account |",
    "| --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
};

const ladderTable = (): string => {
  const t = messages("en").pricing;
  const page = pricingPage("en", t);

  const rows = page.ladder.map((row) => {
    const excl = row.price === null ? "$0 (Free)" : `${row.price.excluded}/mo`;

    const incl =
      row.price === null
        ? "$0 (Free)"
        : `${row.price.included}/mo (incl. ${rateCard.displayVatRate}% VAT)`;

    return `| ${row.accounts} | ${excl} | ${incl} |`;
  });

  return [
    "| Account band | Monthly rate per account (excl. VAT) | With France's VAT |",
    "| --- | --- | --- |",
    ...rows,
  ].join("\n");
};

/** Clean Markdown mirror of /pricing, derived 100% from pricing.ts and rateCard. */
export const pricingMarkdown = (origin: string): string => {
  const t = messages("en").pricing;
  const page = pricingPage("en", t);
  const freeAccounts = freeAccountsOf(rateCard);

  const includedFeatures = page.rateCard.rows
    .filter((row) => row.check === true)
    .map((row) => `- **${row.name}** (${row.values[0]}): ${row.note ?? ""}`);

  const meterRows = page.meters.map((meter) => {
    const overage = meter.priceText ?? t.coming;

    return `| ${meter.name} | ${meter.allowance} | ${overage} | ${meter.note ?? ""} |`;
  });

  const xRows = page.x.rates.map(
    (rate) =>
      `| ${rate.name} | ${rate.price.excluded} | ${rate.price.included} |`
  );

  const faq = pricingFaq("en", page);

  return [
    "# Peal Pricing",
    "",
    `> ${pricingSummary("en", page)}`,
    "",
    `Canonical URL: ${absoluteUrl(origin, "/pricing/")}`,
    "",
    "## Free to Start",
    "",
    `- **First ${freeAccounts} connected accounts:** Free ($0/month), no credit card required.`,
    `- **API & MCP rate limit without a payment method:** ${rateCard.apiRequestsPerMinute.withoutPaymentMethod} requests/minute (${defaultApiRequestsPerMinute} req/min with a payment method; up to ${rateCard.apiRequestsPerMinute.onRequest} req/min on request).`,
    `- **Media storage:** ${page.storage}`,
    "- **Self-hosted option:** AGPL-3.0 open source, free, every feature included, no limits.",
    "",
    "## Graduated Connected-Account Pricing Ladder",
    "",
    ladderTable(),
    "",
    `> ${page.dayRule}`,
    "",
    "## Worked Monthly Bill Examples",
    "",
    pricedExamplesTable(),
    "",
    "### Partial-Month Billing Example",
    "",
    page.partMonth.text,
    "",
    "## Included on Every Tier (Including Free)",
    "",
    ...includedFeatures,
    "",
    "## Usage Meters & Included Monthly Allowances",
    "",
    "| Meter | Included monthly allowance | Overage rate | Notes |",
    "| --- | --- | --- | --- |",
    ...meterRows,
    "",
    "## X API Pass-Through Rates",
    "",
    `${t.meters.x.lead} ${page.x.ceiling} ${page.x.readOn}`,
    "",
    "| X API call | Rate (excl. VAT) | Rate (incl. 20% French VAT) |",
    "| --- | --- | --- |",
    ...xRows,
    "",
    "## Enterprise & Self-Hosted",
    "",
    `- **${page.enterprise.title} (${page.enterprise.price}):** ${page.enterprise.line} Includes: ${page.enterprise.items.join("; ")}. Contact: hello@peal.social.`,
    `- **${t.selfHosted.title} (${t.selfHosted.price}):** ${t.selfHost} Includes: ${t.selfHosted.items.join("; ")}. Guide: ${defaultDocsOrigin}/peal-api/self-hosting`,
    "",
    "## Billing Terms & Taxes",
    "",
    `- ${t.legal.billing}`,
    `- ${t.legal.cancel}`,
    `- ${t.legal.withdrawal}`,
    `- ${t.legal.prices}`,
    `- ${page.vat}`,
    "",
    "## Pricing FAQ",
    "",
    ...faq.flatMap(({ answer, question }) => [
      `### ${question}`,
      "",
      answer,
      "",
    ]),
  ].join("\n");
};

/** Clean Markdown mirror of / (homepage), derived from code and i18n messages. */
export const indexMarkdown = (
  origin: string,
  changelog: readonly ChangelogHeadline[] = []
): string => {
  const t = messages("en").home;
  const pricing = pricingPage("en", messages("en").pricing);
  const freeAccounts = freeAccountsOf(rateCard);
  const faq = faqGroups("en");

  const social = groupNames("social");
  const chat = groupNames("chat");
  const blog = groupNames("blog");
  const ads = groupNames("ads");

  const faqLines = faq.flatMap((group) => [
    `### ${group.title}`,
    "",
    ...group.questions.flatMap(({ answer, question }) => [
      `**${question}**`,
      "",
      answer,
      "",
    ]),
  ]);

  const recentChanges =
    changelog.length === 0
      ? []
      : [
          "## Recent Releases",
          "",
          ...changelog
            .slice(0, 5)
            .map(
              (item) =>
                `- **${item.date}** — [${item.title}](${absoluteUrl(origin, `/changelog/#${item.slug}`)}): ${item.summary}`
            ),
          "",
        ];

  return [
    "# Peal — Unified Social Media & AI Marketing Infrastructure",
    "",
    `> Peal is an open-source (AGPL-3.0) social media scheduling platform and unified API for teams, developers, and AI agents. Connect ${platformCount} publishing channels across social networks, chats, and blogs plus ${ads.length} ad networks through one workspace, one OpenAPI 3.1 REST API, a TypeScript SDK, a CLI, an MCP server, and n8n nodes.`,
    "",
    `Canonical URL: ${absoluteUrl(origin, "/")}`,
    "",
    "## Products",
    "",
    `- **PealCreative (Web App):** ${t.studio.lead} (${defaultAppOrigin})`,
    `- **PealAPI (Developers & AI Agents):** ${t.api.lead} (${defaultDocsOrigin}/developers)`,
    "",
    "## Supported Platforms (From Contract)",
    "",
    `- **Social networks (${social.length}):** ${formatList(social)}`,
    `- **Chat & messaging channels (${chat.length}):** ${formatList(chat)}`,
    `- **Blog platforms (${blog.length}):** ${formatList(blog)}`,
    `- **Ad networks (${ads.length}):** ${formatList(ads)}`,
    "",
    "## Developer & AI Agent Surfaces",
    "",
    `- **REST API (OpenAPI 3.1):** ${absoluteUrl(origin, "/openapi.json")} — Reference: ${defaultDocsOrigin}/reference`,
    `- **TypeScript SDK:** \`npm install @peal-social/sdk\` — ${defaultDocsOrigin}/peal-api/sdks`,
    `- **Command Line (CLI):** \`npm install --global @peal-social/cli\` or \`brew install peal-social/tap/peal\` — ${defaultDocsOrigin}/developers/cli`,
    `- **Remote MCP Server:** \`${defaultAppOrigin}/api/mcp\` (Streamable HTTP, OAuth 2.1 + API key auth) — ${defaultDocsOrigin}/developers/mcp`,
    `- **Agent Skill Discovery:** ${absoluteUrl(origin, `${skillsRoot}/index.json`)}`,
    `- **n8n Community Nodes:** \`@peal-social/n8n-nodes-peal\` — ${defaultDocsOrigin}/developers/n8n`,
    `- **Signed Webhooks:** HMAC-signed real-time delivery events — ${defaultDocsOrigin}/developers/webhooks`,
    "",
    "## Pricing at a Glance",
    "",
    `- **Free tier:** First ${freeAccounts} connected accounts free forever, no credit card needed.`,
    `- **Graduated bands:** ${pricing.ladder.map((row) => `${row.accounts}: ${row.price === null ? "Free" : `${row.price.excluded}/account/mo`}`).join(" · ")}.`,
    `- **Full pricing breakdown & worked examples:** ${absoluteUrl(origin, "/pricing.md")}`,
    `- **Self-hosted:** Free, AGPL-3.0 open source (Postgres + S3-compatible storage).`,
    "",
    ...recentChanges,
    "## Frequently Asked Questions",
    "",
    ...faqLines,
  ].join("\n");
};

/** Clean Markdown guide for AI agents integrating with Peal (/agents.md). */
export const agentsMarkdown = (origin: string): string => {
  const freeAccounts = freeAccountsOf(rateCard);

  return [
    "# Peal for AI Agents (MCP, CLI, SDK, and Agent Skills)",
    "",
    `> Connect Claude Code, Cursor, Codex, ChatGPT, Gemini CLI, Hermes Agent, or custom autonomous agents to Peal to draft, validate, schedule, and publish across ${platformCount} social, chat, and blog channels with workspace-scoped OAuth permissions and full audit logging.`,
    "",
    `Canonical URL: ${absoluteUrl(origin, "/agents/")}`,
    `Agent Skill Index: ${absoluteUrl(origin, `${skillsRoot}/index.json`)}`,
    `Agent SKILL.md: ${absoluteUrl(origin, `${skillsRoot}/peal/${skillDocument}`)}`,
    "",
    "## Ways an Agent Connects to Peal",
    "",
    "| Interface | Best for | Authentication | Endpoint / Install |",
    "| --- | --- | --- | --- |",
    `| Remote MCP Server | Claude Code, Cursor, ChatGPT, Claude, VS Code, Hermes | OAuth 2.1 in browser or Bearer API key | \`${defaultAppOrigin}/api/mcp\` |`,
    "| CLI (`peal`) | Shell-capable coding agents and CI/CD pipelines | `peal login` or `PEAL_API_KEY` | `npm i -g @peal-social/cli` / `brew install peal-social/tap/peal` |",
    `| HTTP API & TypeScript SDK | Custom agent runtimes, backends, webhooks | Bearer \`PEAL_API_KEY\` | \`npm i @peal-social/sdk\` / \`${absoluteUrl(origin, "/openapi.json")}\` |`,
    "| n8n Nodes | Visual & event-driven agent workflows | Peal API credentials | `@peal-social/n8n-nodes-peal` |",
    "",
    "## Quick Setup Commands",
    "",
    "### Claude Code",
    "```sh",
    `claude mcp add --transport http peal ${defaultAppOrigin}/api/mcp`,
    "# Or install the official plugin + skill:",
    "/plugin install peal --marketplace peal-social/peal",
    "```",
    "",
    "### Cursor & Generic MCP Clients",
    "```json",
    JSON.stringify(
      {
        mcpServers: {
          peal: {
            type: "http",
            url: `${defaultAppOrigin}/api/mcp`,
          },
        },
      },
      null,
      2
    ),
    "```",
    "",
    "### Headless Agent (API Key)",
    "```json",
    JSON.stringify(
      {
        mcpServers: {
          peal: {
            headers: { Authorization: "Bearer $PEAL_API_KEY" },
            type: "http",
            url: `${defaultAppOrigin}/api/mcp`,
          },
        },
      },
      null,
      2
    ),
    "```",
    "",
    "## Scoped Permissions & Safety Guardrails",
    "",
    "| Scope | Allowed operations |",
    "| --- | --- |",
    "| `workspace:read` | Read posts, accounts, media, analytics, inbox, and audit logs. Mutates nothing. |",
    "| `workspace:write` | Create drafts, upload media, save queues and tags without publishing or firing automations/webhooks. |",
    "| `workspace:publish` | Schedule and publish posts, approve posts, reply to comments, send messages, and manage automations or webhooks. |",
    "| `workspace:ads` | Connect ad accounts and boost published posts within owner spend ceilings. |",
    "",
    "- **Draft-only mode:** Omit `workspace:publish` so an agent drafts posts while humans approve and publish.",
    "- **Human-only boundaries:** Deleting resources, confirming unconfirmed platform posts, changing billing/spend caps, disconnecting accounts, and rotating webhook secrets stay strictly human-only.",
    "- **Idempotency & duplicate protection:** Every mutation accepts an `Idempotency-Key` / `commandId`, and Peal rejects duplicate posts to the same account within 23 hours unless `allowDuplicate` is explicitly set.",
    "- **Audit trail:** Every MCP, CLI, and API call is logged in the workspace audit log with its surface and actor.",
    "",
    "## Rate Limits & Free Tier",
    "",
    `- Start free with up to ${freeAccounts} connected accounts (no credit card required).`,
    `- API & MCP rate limits: ${rateCard.apiRequestsPerMinute.withoutPaymentMethod} req/min without a payment method, ${defaultApiRequestsPerMinute} req/min with a payment method, up to ${rateCard.apiRequestsPerMinute.onRequest} req/min on request.`,
    "",
    "## References",
    "",
    `- [Posting from an AI agent](${defaultDocsOrigin}/developers/agents)`,
    `- [MCP setup & tool list](${defaultDocsOrigin}/developers/mcp)`,
    `- [CLI reference](${defaultDocsOrigin}/developers/cli)`,
    `- [OpenAPI 3.1 specification](${absoluteUrl(origin, "/openapi.json")})`,
    `- [Pricing breakdown](${absoluteUrl(origin, "/pricing.md")})`,
    "",
  ].join("\n");
};

/** Generates /llms.txt for peal.social following the llms.txt specification. */
export const llmsTxt = (
  origin: string,
  changelog: readonly ChangelogHeadline[] = []
): string => {
  const freeAccounts = freeAccountsOf(rateCard);
  const pricing = pricingPage("en", messages("en").pricing);
  const social = groupNames("social");
  const chat = groupNames("chat");
  const blog = groupNames("blog");
  const ads = groupNames("ads");

  const changelogLines =
    changelog.length === 0
      ? [
          `- [Changelog](${absoluteUrl(origin, "/changelog/")}): Product releases and platform updates.`,
          `- [Changelog RSS](${absoluteUrl(origin, "/changelog/rss.xml")}): Machine-readable release feed.`,
        ]
      : [
          `- [Changelog](${absoluteUrl(origin, "/changelog/")}): Full release history.`,
          `- [Changelog RSS](${absoluteUrl(origin, "/changelog/rss.xml")}): Live release feed.`,
          ...changelog
            .slice(0, 5)
            .map(
              (item) =>
                `- [${item.date}: ${item.title}](${absoluteUrl(origin, `/changelog/#${item.slug}`)}): ${item.summary}`
            ),
        ];

  return [
    "# Peal",
    "",
    `> Open-source (AGPL-3.0) social media scheduling platform and unified API for teams, developers, and AI agents. Publish across ${platformCount} social, chat, and blog channels and manage ${ads.length} ad networks via web app, REST API, TypeScript SDK, CLI, remote MCP server, and n8n.`,
    "",
    "## Key Facts",
    "",
    "- **License:** AGPL-3.0 for the server and the apps. The TypeScript SDK, the API contract and the agent skills are Apache-2.0, and `@peal-social/n8n-nodes-peal` is MIT. Fully self-hostable with Postgres and S3-compatible storage.",
    `- **Pricing:** Usage-based per connected account per day in USD. First ${freeAccounts} connected accounts are free (no credit card). Bands: ${pricing.ladder.map((row) => `${row.accounts} = ${row.price === null ? "$0" : `${row.price.excluded}/account/mo`}`).join(", ")}. Unlimited team members, workspaces, and scheduled posts on every tier.`,
    `- **Worked monthly examples (excl. VAT):** ${pricing.examples.map((ex) => `${ex.accounts} accounts = ${ex.price === null ? "$0" : ex.price.excluded}`).join(" · ")}.`,
    `- **Channels (${platformCount}):** Social (${formatList(social)}); Chat (${formatList(chat)}); Blogs (${formatList(blog)}).`,
    `- **Ad networks (${ads.length}):** ${formatList(ads)}.`,
    `- **Developer surfaces:** OpenAPI 3.1 REST API, TypeScript SDK (\`@peal-social/sdk\`), CLI (\`@peal-social/cli\`), Remote MCP server (\`${defaultAppOrigin}/api/mcp\`), Agent Skills, n8n community nodes (\`@peal-social/n8n-nodes-peal\`), signed webhooks.`,
    "",
    "## Machine-Readable Pages",
    "",
    `- [Home (Markdown)](${absoluteUrl(origin, "/index.md")}): Product overview, supported platforms, developer interfaces, and FAQ.`,
    `- [Pricing (Markdown)](${absoluteUrl(origin, "/pricing.md")}): Complete rate card, account bands, worked monthly bill examples, meters, X pass-through rates, and limits.`,
    `- [2026 Platform Specs & API Limits (Markdown)](${absoluteUrl(origin, "/platform-specs.md")}): Verified text limits, 6 character counting engines, media caps, and thread rules across all publishing platforms.`,
    ...landingSlugs.map((slug) => {
      const data = landingPageData(slug, "en");

      return `- [${data.title} (Markdown)](${absoluteUrl(origin, `/${slug}.md`)}): ${data.description}`;
    }),
    `- [Full Site Summary](${absoluteUrl(origin, "/llms-full.txt")}): Single-file Markdown bundle of Peal's site overview, pricing, agent guide, and recent releases.`,
    `- [API Catalog (RFC 9727)](${absoluteUrl(origin, "/.well-known/api-catalog")}): Linkset pointing to the OpenAPI spec, docs, and live status.`,
    `- [OpenAPI 3.1 Document](${absoluteUrl(origin, "/openapi.json")}): Complete public HTTP API specification generated from peal-contract.`,
    `- [Agent Skills Discovery](${absoluteUrl(origin, `${skillsRoot}/index.json`)}): Agent Skills 0.2.0 manifest and SKILL.md.`,
    "",
    "## Platform API Guides (Markdown)",
    "",
    ...Object.values(platformProfiles).map(
      (profile) =>
        `- [${profile.name} API & Limits](${absoluteUrl(origin, `/platforms/${profile.slug}.md`)}): ${profile.auth.en}.`
    ),
    "",
    "## Documentation & Blog",
    "",
    `- [Docs llms.txt](${defaultDocsOrigin}/llms.txt): Complete documentation index in Markdown.`,
    `- [Docs llms-full.txt](${defaultDocsOrigin}/llms-full.txt): Full documentation corpus for RAG and grounding.`,
    `- [API Quickstart](${defaultDocsOrigin}/peal-api/quickstart): Publish your first post in TypeScript or curl.`,
    `- [API Reference](${defaultDocsOrigin}/reference): Endpoint-by-endpoint HTTP reference.`,
    `- [Platforms Reference](${defaultDocsOrigin}/peal-creative/channels/platforms): Per-platform OAuth, text limits, media rules, and capabilities.`,
    `- [Self-Hosting Guide](${defaultDocsOrigin}/peal-api/self-hosting): Run Peal on your own infrastructure.`,
    `- [Blog](${absoluteUrl(origin, "/blog")}): Engineering write-ups, guides, and release posts.`,
    `- [Blog llms.txt](${absoluteUrl(origin, "/blog/llms.txt")}): Markdown index of engineering guides and posts.`,
    `- [Blog RSS](${absoluteUrl(origin, "/blog/rss.xml")}): RSS 2.0 feed of guides and announcements.`,
    `- [Live Status](${defaultStatusOrigin}): Real-time service health for app, API, docs, and site.`,
    "",
    "## Changelog & Releases",
    "",
    ...changelogLines,
    "",
  ].join("\n");
};

/** Single-file Markdown bundle (/llms-full.txt) for LLMs and RAG ingestion. */
export const llmsFullTxt = (
  origin: string,
  changelog: readonly ChangelogHeadline[] = []
): string =>
  [
    indexMarkdown(origin, changelog).trimEnd(),
    "",
    "---",
    "",
    pricingMarkdown(origin).trimEnd(),
    "",
    "---",
    "",
    agentsMarkdown(origin).trimEnd(),
    "",
    "---",
    "",
    platformSpecsMarkdown(origin).trimEnd(),
    "",
  ].join("\n");

/** RFC 9727 /.well-known/api-catalog linkset+json document. */
export const apiCatalogJson = (origin: string): string =>
  `${JSON.stringify(
    {
      linkset: [
        {
          anchor: `${defaultAppOrigin}/api/v1`,
          "service-desc": [
            {
              href: absoluteUrl(origin, "/openapi.json"),
              type: "application/openapi+json",
            },
          ],
          "service-doc": [
            {
              href: `${defaultDocsOrigin}/reference`,
              type: "text/html",
            },
            {
              href: `${defaultDocsOrigin}/llms.txt`,
              type: "text/markdown",
            },
          ],
          status: [
            {
              href: defaultStatusOrigin,
              type: "text/html",
            },
          ],
        },
        {
          anchor: `${defaultAppOrigin}/api/mcp`,
          describedby: [
            {
              href: absoluteUrl(origin, "/agents.md"),
              type: "text/markdown",
            },
            {
              href: `${defaultDocsOrigin}/developers/mcp`,
              type: "text/html",
            },
          ],
          status: [
            {
              href: defaultStatusOrigin,
              type: "text/html",
            },
          ],
        },
      ],
    },
    null,
    2
  )}\n`;
