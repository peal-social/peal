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
  const mcpDoc = docs.find((entry) => entry.id === "mcp");
  const errorsDoc = docs.find((entry) => entry.id === "developers/errors");

  const mcpDescription =
    mcpDoc?.data.description ??
    "Add Peal to Claude, Cursor, Codex, VS Code, Grok Bot, Muse, or any other app that supports MCP.";

  const errorsDescription =
    errorsDoc?.data.description ??
    "What Peal's error codes mean, and what to do about each one.";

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
      "> Open-source marketing platform for teams and agents to publish posts, run ads, and see what works. Only a signed-in workspace owner can approve an ad change.",
      "",
      "- Peal Publish schedules posts to LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, and Bluesky from one draft. The composer checks each network's rules.",
      "- Peal Ads shows Meta and Google Ads results. Agents, and code using the API, propose changes. A workspace owner approves them, and Peal refuses any that go past the account's spending limits.",
      "- Peal Analytics collects impressions, engagements, and views for connected accounts, and keeps paid results separate.",
      "- Peal Agents is an MCP server and an HTTP API, with TypeScript and Python SDKs and a CLI. Peal is open source and can be self-hosted.",
      "",
      "Agent instructions:",
      "",
      `- Every docs page has a Markdown version by adding \`.md\` to its URL, and every section has its own index at \`${SITE_ORIGIN}/docs/<section>/llms.txt\`.`,
      "- To act on a workspace, connect to the MCP server at `https://api.peal.social/api/mcp` (Streamable HTTP, OAuth 2.1 or an API key).",
      `- To write code, use \`@peal-social/sdk\` (TypeScript) or \`peal-social\` (Python). The OpenAPI 3.1 document is at \`https://api.peal.social/openapi.json\` (${String(openApi.endpointCount)} endpoints in ${String(openApi.namespaces.length)} groups).`,
      "- Human-only actions return `403 HumanSessionRequired`: approving ad changes, connecting accounts (except Bluesky with an app password), managing members, API keys, webhooks, and billing, deleting a workspace, and scheduling unapproved YouTube or TikTok Direct Post targets. Don't retry. Ask a person signed in to the app.",
      "- Before scheduling a post, validate it with `POST /v1/posts/validate`. Creating a post does not validate it.",
      "",
      "## Start here",
      "",
      `- [Product overview](${SITE_ORIGIN}/index.md): What Peal does, supported networks, pricing summary, and self-hosting overview.`,
      ...(startTab === undefined ? [] : docLinesOfSection(startTab, docs)),
      `- [Connect an agent with MCP](${SITE_ORIGIN}/docs/mcp.md): ${mcpDescription}`,
      `- [Errors](${SITE_ORIGIN}/docs/developers/errors.md): ${errorsDescription}`,
      `- [Agent skill](${SITE_ORIGIN}/SKILL.md): Installable SKILL.md for coding agents, with MCP tools, CLI usage, and safety rules.`,
      `- [Agent skills discovery index](${SITE_ORIGIN}/.well-known/agent-skills/index.json): Machine-readable skill metadata, SHA-256 digests, MCP endpoint, and OpenAPI spec URL.`,
      "- [Live demo](https://app.peal.social/demo): Interactive workspace sandbox with no account required.",
      "",
      "## Documentation sections",
      "",
      ...sectionLines,
      "",
      "## Product and feeds",
      "",
      `- [Pricing](${SITE_ORIGIN}/pricing.md): Plans, USD prices, and limits.`,
      `- [Enterprise](${SITE_ORIGIN}/enterprise.md): Single sign-on, roles, the audit log, and self-hosting.`,
      `- [API catalog](${SITE_ORIGIN}/.well-known/api-catalog): RFC 9727 linkset for OpenAPI, API docs, and capabilities.`,
      ...(changelogLines.length > 0
        ? [
            `- [Changelog](${SITE_ORIGIN}/changelog.md): Changes to Peal, in Markdown.`,
            ...changelogLines,
            `- [Changelog RSS](${SITE_ORIGIN}/rss.xml): The changelog as an RSS feed.`,
            `- [Changelog JSON Feed](${SITE_ORIGIN}/changelog/feed.json): The changelog as a JSON Feed 1.1.`,
          ]
        : []),
      "",
      "## Blog",
      "",
      `- [Blog index](${SITE_ORIGIN}/blog.md): All published posts from the Peal team in Markdown.`,
      `- [Blog RSS](${SITE_ORIGIN}/blog/rss.xml): Blog posts as an RSS feed.`,
      ...blogLines,
      "",
      "## Legal and security",
      "",
      `- [Legal hub](${SITE_ORIGIN}/legal): Legal notice, terms, privacy, DPA, data deletion, cookies, and security.`,
      `- [Security and licensing](${SITE_ORIGIN}/legal/security.md): Encryption, HumanSessionRequired gate, breach notification, and AGPL-3.0-only / Apache-2.0 boundary.`,
      `- [Privacy policy](${SITE_ORIGIN}/legal/privacy-policy.md): Data collection, GDPR legal bases, platform OAuth scopes, retention, and rights.`,
      `- [Legal notice](${SITE_ORIGIN}/legal/legal-notice): Publisher, hosting providers, Digital Services Act contacts, and consumer mediator.`,
      `- [Data processing agreement](${SITE_ORIGIN}/legal/dpa): GDPR Article 28 processor terms, sub-processors, and security measures for Peal Cloud.`,
      `- [Terms of service](${SITE_ORIGIN}/legal/terms-of-service): Subscription billing, cancellation, withdrawal, platform rules, EU Data Act switching, and licensing.`,
      `- [Cookie policy](${SITE_ORIGIN}/legal/cookie-policy): Cookies, browser storage, analytics, and support chat lifetimes.`,
      `- [Data deletion](${SITE_ORIGIN}/legal/data-deletion): How to disconnect accounts, revoke upstream access, or delete workspace data.`,
      "",
      "## Optional",
      "",
      `- [llms-full.txt](${SITE_ORIGIN}/llms-full.txt): Every guide, pricing table, changelog entry, and blog post in one file. Large; prefer the section indexes above.`,
      "- [peal-social/peal](https://github.com/peal-social/peal): The app, server, and docs (AGPL-3.0-only).",
      "- [peal-social/peal-typescript-sdk](https://github.com/peal-social/peal-typescript-sdk): TypeScript SDK (Apache-2.0).",
      "- [peal-social/peal-python-sdk](https://github.com/peal-social/peal-python-sdk): Python SDK (Apache-2.0).",
      "",
    ].join("\n")
  );
};
