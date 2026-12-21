import type { APIRoute } from "astro";
import { getCollection } from "astro:content";

import {
  formatIsoDate,
  loadOpenApiSummary,
  SITE_ORIGIN,
} from "../lib/site-content.ts";

export const GET: APIRoute = async () => {
  const [docs, blog, changelog] = await Promise.all([
    getCollection("docs"),
    getCollection("blog"),
    getCollection("changelog"),
  ]);

  const openApi = loadOpenApiSummary();

  const sortedDocs = [...docs].toSorted(
    (left, right) => left.data.order - right.data.order
  );

  const sortedBlog = blog
    .filter((entry) => entry.data.draft !== true)
    .toSorted(
      (left, right) =>
        right.data.publishedAt.getTime() - left.data.publishedAt.getTime()
    );

  const sortedChangelog = [...changelog].toSorted(
    (left, right) =>
      right.data.publishedAt.getTime() - left.data.publishedAt.getTime()
  );

  const docLines = [
    `- [Overview & Quickstart](${SITE_ORIGIN}/docs): Architecture guarantees, quickstart paths for teams, AI agents, developers, and self-hosters.`,
    ...sortedDocs.map(
      (entry) =>
        `- [${entry.data.title}](${SITE_ORIGIN}/docs/${entry.id}) ([Markdown](${SITE_ORIGIN}/docs/${entry.id}.md)): ${entry.data.description}`
    ),
  ];

  const blogLines = sortedBlog.map(
    (entry) =>
      `- [${entry.data.title}](${SITE_ORIGIN}/blog/${entry.id}) ([Markdown](${SITE_ORIGIN}/blog/${entry.id}.md), ${formatIsoDate(entry.data.publishedAt)}): ${entry.data.description}`
  );

  const changelogLines = sortedChangelog.map(
    (entry) =>
      `- [${entry.data.version} — ${entry.data.title}](${SITE_ORIGIN}/changelog/${entry.id}) ([Markdown](${SITE_ORIGIN}/changelog/${entry.id}.md), ${formatIsoDate(entry.data.publishedAt)}): ${entry.data.summary}`
  );

  const content = [
    "# Peal",
    "",
    "> Open-source social media scheduling across 8 social networks (LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky) and safety-first Meta Ads & Google Ads v26 control plane for teams and AI agents. English-only, USD-only SaaS billing (connected external ad accounts operate in their native ISO-4217 currency), AGPL-3.0-only core with Apache-2.0 Fern SDKs and agent skill.",
    "",
    "## Agent Directives",
    "",
    "- **Remote MCP Endpoint:** `https://api.peal.social/api/mcp` (Streamable HTTP with RFC 9728 OAuth 2.1 discovery; `/api/mcp` on self-hosted instances).",
    `- **Live OpenAPI 3.1 Specification:** \`https://api.peal.social/openapi.json\` (${String(openApi.endpointCount)} typed endpoints across ${String(openApi.namespaces.length)} namespaces).`,
    "- **Ads Safety Invariant (`HumanSessionRequired`):** Ad accounts connect read-only by default. AI agents and API keys may ONLY draft Change Sheets via `ProposeAdChange` (`Peal_ProposeAdChange_send`); approving or rolling back live ad spend (`ApproveAdChange`, `RollbackAdChange`, billing, erasure) structurally requires an authenticated human workspace-owner browser session and returns `403 HumanSessionRequired` for non-human callers.",
    "- **SDKs & Skill:** Always target the latest `@peal-social/sdk` (TypeScript, Apache-2.0) or `peal-social` (Python, Apache-2.0) and consult `SKILL.md` (`https://github.com/peal-social/peal/blob/main/packages/skills/skills/peal/SKILL.md`).",
    `- **Full Markdown Corpus:** Fetch [llms-full.txt](${SITE_ORIGIN}/llms-full.txt) or any individual \`.md\` sibling URL below for zero-HTML ingestion.`,
    "",
    "## Documentation",
    "",
    ...docLines,
    "",
    "## Blog",
    "",
    ...blogLines,
    "",
    "## Product & Releases",
    "",
    `- [Homepage](${SITE_ORIGIN}/): Peal social publishing and Meta/Google Ads control plane overview.`,
    `- [Pricing](${SITE_ORIGIN}/pricing): Flat USD pricing ($0 Free, $29 Pro, $49 Agency, $99 Scale, $0 forever Self-Hosted) with zero per-seat fees.`,
    `- [Legal Center](${SITE_ORIGIN}/legal): Privacy Policy (${SITE_ORIGIN}/legal/privacy-policy), Terms of Service, Cookie Policy, and Security & Licensing.`,
    `- [Changelog](${SITE_ORIGIN}/changelog): Peal V2 release history.`,
    ...changelogLines,
    `- [Changelog RSS Feed](${SITE_ORIGIN}/rss.xml): RSS 2.0 feed of product updates.`,
    `- [Changelog JSON Feed](${SITE_ORIGIN}/changelog/feed.json): JSON Feed 1.1 of product updates.`,
    `- [Blog RSS Feed](${SITE_ORIGIN}/blog/rss.xml): RSS 2.0 feed of engineering posts.`,
    `- [Search Index JSON](${SITE_ORIGIN}/search-index.json): Structured site search index.`,
    "",
    "## Repositories",
    "",
    "- [peal-social/peal](https://github.com/peal-social/peal): Core monorepo (AGPL-3.0-only; shared schemas and agent skill Apache-2.0).",
    "- [peal-social/peal-typescript-sdk](https://github.com/peal-social/peal-typescript-sdk): Generated TypeScript SDK (Apache-2.0).",
    "- [peal-social/peal-python-sdk](https://github.com/peal-social/peal-python-sdk): Generated Python SDK (Apache-2.0).",
    "",
  ].join("\n");

  return new Response(content, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
};
