import {
  marketingAdNetworks,
  marketingPlatformSpecs,
  marketingPricingCards,
  marketingPricingMeta,
} from "@peal/ui/marketing";
import type { APIRoute } from "astro";

import { mcpToolCount } from "../lib/marketing-data.ts";
import { products } from "../lib/products.ts";
import { loadOpenApiSummary, SITE_ORIGIN } from "../lib/site-content.ts";
import { markdownResponse } from "../lib/text-response.ts";

export const GET: APIRoute = () => {
  const openApi = loadOpenApiSummary();

  const socialNetworkList = marketingPlatformSpecs
    .map((spec) => spec.label)
    .join(", ");

  const adNetworkList = marketingAdNetworks
    .map((network) => network.label)
    .join(" and ");

  return markdownResponse(
    [
      `> Documentation Index: ${SITE_ORIGIN}/llms.txt`,
      `> Canonical URL: ${SITE_ORIGIN}/`,
      "",
      "# Peal",
      "",
      "> Peal is the modern marketing infrastructure for teams and agents. Publish posts, run ads, and see what worked.",
      "",
      "## Products",
      "",
      `- **${products.publish.name}**: Write once and schedule across ${String(marketingPlatformSpecs.length)} social networks (${socialNetworkList}) with per-network overrides, pre-flight rule validation (\`POST /v1/posts/validate\`), weekly queue slots, zero-recompression media uploads, and no-login client review links.`,
      `- **${products.ads.name}**: View ${adNetworkList} results, let teammates and AI agents propose Change Sheets with rationale and spend delta, enforce daily and monthly spend limits, require signed-in workspace owner approval (\`HumanSessionRequired\`), verify updates on the network, and roll back changes.`,
      `- **${products.analytics.name}**: Track impressions, engagements, and views across every connected account (including posts published outside Peal) with organic and paid metrics strictly separated.`,
      `- **${products.agents.name}**: Remote MCP server with ${String(mcpToolCount)} curated tools (\`https://api.peal.social/api/mcp\`, Streamable HTTP, OAuth 2.1 or scoped API keys) for Claude, Codex, Cursor, VS Code, Grok Bot, Muse, and OpenCode, alongside an OpenAPI 3.1 HTTP API (${String(openApi.endpointCount)} endpoints in ${String(openApi.namespaces.length)} groups), Apache-2.0 TypeScript (\`@peal-social/sdk\`) and Python (\`peal-social\`) SDKs, Standard Webhooks, and the \`@peal-social/cli\` CLI.`,
      "",
      "## Pricing (USD)",
      "",
      marketingPricingMeta.billingNote,
      "",
      ...marketingPricingCards.map(
        (card) => `- **${card.name}** (${card.priceLabel}): ${card.description}`
      ),
      "",
      "## Open source and self-hosting",
      "",
      "Peal is open source under `AGPL-3.0-only` (with Apache-2.0 integration packages `@peal/shared`, `@peal-social/skills`, and the external TypeScript and Python SDKs). You can self-host Peal with Docker Compose in two containers (the Peal app and a PostgreSQL database) with no limits on accounts or teammates.",
      "",
      "## Key links",
      "",
      `- [Pricing](${SITE_ORIGIN}/pricing.md): Full plan comparison and FAQ.`,
      `- [Documentation](${SITE_ORIGIN}/docs.md): Guides, platform rules, API, and self-hosting.`,
      `- [Connect with MCP](${SITE_ORIGIN}/docs/mcp.md): Add Peal to Claude, Cursor, Codex, VS Code, Grok Bot, Muse, or OpenCode.`,
      `- [Agent skill](${SITE_ORIGIN}/SKILL.md): Installable SKILL.md with MCP tools, CLI usage, and safety rules.`,
      `- [Documentation index](${SITE_ORIGIN}/llms.txt): Complete index of Markdown docs, feeds, and legal pages.`,
      `- [Blog](${SITE_ORIGIN}/blog.md): Engineering posts and release stories.`,
      `- [Changelog](${SITE_ORIGIN}/changelog.md): Release history.`,
      "",
    ].join("\n")
  );
};
