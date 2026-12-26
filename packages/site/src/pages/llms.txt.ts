import type { APIRoute } from "astro";
import { getCollection } from "astro:content";

import { docLinesOfSection } from "../lib/docs-markdown.ts";
import { docsNav } from "../lib/docs-nav.ts";
import {
  formatIsoDate,
  loadOpenApiSummary,
  SITE_ORIGIN,
} from "../lib/site-content.ts";
import { plainTextResponse } from "../lib/text-response.ts";

export const GET: APIRoute = async () => {
  const [docs, blog, changelog] = await Promise.all([
    getCollection("docs"),
    getCollection("blog"),
    getCollection("changelog"),
  ]);

  const openApi = loadOpenApiSummary();
  const startTab = docsNav.find((tab) => tab.id === "get-started");

  const sectionLines = docsNav
    .filter((tab) => tab.id !== "get-started")
    .map(
      (tab) =>
        `- [${tab.label}](${SITE_ORIGIN}/docs/${tab.id}/llms.txt): ${tab.summary}`
    );

  const blogLines = blog
    .filter((entry) => entry.data.draft !== true)
    .toSorted(
      (left, right) =>
        right.data.publishedAt.getTime() - left.data.publishedAt.getTime()
    )
    .map(
      (entry) =>
        `- [${entry.data.title}](${SITE_ORIGIN}/blog/${entry.id}.md) (${formatIsoDate(entry.data.publishedAt)}): ${entry.data.description}`
    );

  const changelogLines = changelog
    .toSorted(
      (left, right) =>
        right.data.publishedAt.getTime() - left.data.publishedAt.getTime()
    )
    .map(
      (entry) =>
        `- [${entry.data.version}: ${entry.data.title}](${SITE_ORIGIN}/changelog/${entry.id}.md) (${formatIsoDate(entry.data.publishedAt)}): ${entry.data.summary}`
    );

  return plainTextResponse(
    [
      "# Peal",
      "",
      "> Peal is the modern marketing infrastructure for teams and agents. It publishes posts, manages ads, and reports results, and people approve what matters.",
      "",
      "- Peal Publish schedules posts to LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, and Bluesky from one draft, and checks each network's rules.",
      "- Peal Ads shows Meta and Google Ads results. People and agents propose changes, and a workspace owner approves them within spending limits.",
      "- Peal Analytics collects impressions, engagements, and views for connected accounts, and keeps paid results separate.",
      "- Peal Agents is an MCP server and an HTTP API, with TypeScript and Python SDKs and a CLI. Peal is open source and can be self-hosted.",
      "",
      "## Instructions for AI agents",
      "",
      "- Every docs page has a Markdown version. Add `.md` to its URL.",
      `- Every section has its own index at \`${SITE_ORIGIN}/docs/<section>/llms.txt\`.`,
      "- To act on a workspace, connect to the MCP server at `https://api.peal.social/api/mcp` (Streamable HTTP, OAuth 2.1 or an API key).",
      `- To write code, use \`@peal-social/sdk\` (TypeScript) or \`peal-social\` (Python). The OpenAPI 3.1 document is at \`https://api.peal.social/openapi.json\` (${String(openApi.endpointCount)} endpoints in ${String(openApi.namespaces.length)} groups).`,
      "- Some actions only work for a person signed in to Peal: approving ad changes, connecting accounts, managing members, API keys, webhooks, and billing, and deleting a workspace. They return `403 HumanSessionRequired`. Don't retry. Ask the user to do it in the app.",
      "- Before you schedule a post, check it with `POST /v1/posts/validate`. Creating a post doesn't check it.",
      `- Working in a coding agent? Install the skill: ${SITE_ORIGIN}/SKILL.md`,
      "",
      "## Start here",
      "",
      ...(startTab === undefined ? [] : docLinesOfSection(startTab, docs)),
      `- [Connect an agent with MCP](${SITE_ORIGIN}/docs/mcp.md): Add Peal to Claude, Cursor, Codex, VS Code, or any other app that supports MCP.`,
      `- [Errors](${SITE_ORIGIN}/docs/developers/errors.md): What Peal's error codes mean, and what to do about each one.`,
      "",
      "## Documentation sections",
      "",
      "Each link lists every page in that section.",
      "",
      ...sectionLines,
      "",
      "## Everything in one file",
      "",
      `- [llms-full.txt](${SITE_ORIGIN}/llms-full.txt): Every guide, release note, and blog post. It's large, so prefer the indexes above.`,
      "",
      "## Product",
      "",
      `- [Pricing](${SITE_ORIGIN}/pricing.md): Plans, prices, and limits.`,
      ...changelogLines,
      `- [Changelog feed](${SITE_ORIGIN}/changelog/feed.json): Releases as a JSON Feed.`,
      `- [Legal](${SITE_ORIGIN}/legal): Legal notice, terms, privacy, DPA, cookies, and security.`,
      `- [Legal Notice](${SITE_ORIGIN}/legal/legal-notice): Publisher, hosting providers, and consumer mediator.`,
      `- [Data Processing Agreement](${SITE_ORIGIN}/legal/dpa): GDPR Article 28 processor terms, sub-processors, and security measures for Peal Cloud.`,
      "",
      "## Blog",
      "",
      ...blogLines,
      "",
      "## Source code",
      "",
      "- [peal-social/peal](https://github.com/peal-social/peal): The app, server, and docs (AGPL-3.0).",
      "- [peal-social/peal-typescript-sdk](https://github.com/peal-social/peal-typescript-sdk): TypeScript SDK (Apache-2.0).",
      "- [peal-social/peal-python-sdk](https://github.com/peal-social/peal-python-sdk): Python SDK (Apache-2.0).",
      "",
    ].join("\n")
  );
};
