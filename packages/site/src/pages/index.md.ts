import {
  marketingAdNetworks,
  marketingPlatformSpecs,
  marketingPricingCards,
  marketingPricingMeta,
} from "@peal/ui/marketing";
import type { APIRoute } from "astro";

import {
  mcpToolCount,
  tearModelCount,
  tlaSpecCount,
  z3ProofSuiteCount,
} from "../lib/marketing-data.ts";
import { hasReleases } from "../lib/releases.ts";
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
      "# Peal: Turn agents into marketers",
      "",
      "> Open-source marketing platform for teams and agents to publish posts, run ads, and see what works.",
      "",
      "## What it does",
      "",
      `- **Publish**: Write a post once and schedule it to ${String(marketingPlatformSpecs.length)} networks (${socialNetworkList}). The composer checks the text and files against each network's rules as you type, and takes a shorter text for X. Through the API, every account can have its own text and media. Peal has a week and month calendar, weekly queue slots, a media library that sends your original files, and links where clients approve posts or ask for changes without an account.`,
      `- **Ads**: Read results from ${adNetworkList}. Agents and teammates propose changes with a reason, through MCP, the API, the SDKs, or the command line. Only a workspace owner signed in to Peal can approve one (\`HumanSessionRequired\`). Owners set a daily and a monthly cap for each ad account, and Peal refuses an approval that adds spend past them. After a budget, pause, or resume change, Peal reads the campaign back from the network. An owner can roll a verified change back.`,
      "- **Analytics**: Read the numbers each network shares for your recent posts, including posts published outside Peal. Results refresh about every 30 minutes to 2 hours. Post and ad results are never added together, and unreported numbers stay blank (`null` in the API, `—` in the app).",
      `- **Agents**: Remote MCP server with ${String(mcpToolCount)} tools at \`https://api.peal.social/api/mcp\` (Streamable HTTP), with OAuth sign-in or a scoped API key. Setup steps cover Claude, Cursor, and Codex. An agent with the \`workspace:publish\` scope can schedule posts on its own. YouTube posts and direct TikTok posts from an agent need a person's approval first.`,
      `- **Developers**: OpenAPI 3.1 HTTP API (${String(openApi.endpointCount)} endpoints in ${String(openApi.namespaces.length)} groups), signed webhooks, the \`@peal-social/cli\` command line, and SDKs for TypeScript (\`@peal-social/sdk\`) and Python (\`peal-social\`). The SDKs are in alpha.`,
      "",
      "Try it without an account: https://app.peal.social/demo",
      "",
      "## Verification and open source",
      "",
      `Verified on every build with ${String(z3ProofSuiteCount)} Z3 SMT formal proof suites and ${String(tearModelCount)} stateful Tear worker models, alongside ${String(tlaSpecCount)} TLA+ state-space models. Open source under \`AGPL-3.0-only\` (with Apache-2.0 integration packages \`@peal/shared\`, \`@peal-social/skills\`, and the external TypeScript and Python SDKs). You can self-host Peal with Docker Compose in two containers (the Peal app and PostgreSQL 18) with no limits on accounts or teammates.`,
      "",
      "## Pricing (USD)",
      "",
      marketingPricingMeta.billingNote,
      "",
      ...marketingPricingCards.map(
        (card) => `- **${card.name}** (${card.priceLabel}): ${card.description}`
      ),
      "",
      "",
      "## Key links",
      "",
      "- [Live demo](https://app.peal.social/demo): Interactive workspace sandbox with no account required.",
      `- [Pricing](${SITE_ORIGIN}/pricing.md): Full plan comparison and FAQ.`,
      `- [Documentation](${SITE_ORIGIN}/docs.md): Guides, platform rules, API, and self-hosting.`,
      `- [Connect with MCP](${SITE_ORIGIN}/docs/mcp.md): Add Peal to Claude, Cursor, Codex, and other MCP clients.`,
      `- [Agent skill](${SITE_ORIGIN}/SKILL.md): What an agent needs to know to use Peal.`,
      `- [Agent skills discovery index](${SITE_ORIGIN}/.well-known/agent-skills/index.json): Machine-readable skill metadata, SHA-256 digests, MCP endpoint, and OpenAPI spec URL.`,
      `- [Documentation index](${SITE_ORIGIN}/llms.txt): Complete index of Markdown docs, feeds, and legal pages.`,
      `- [Blog](${SITE_ORIGIN}/blog.md): Posts from the people who build Peal.`,
      ...(hasReleases
        ? [
            `- [Changelog](${SITE_ORIGIN}/changelog.md): Changes to Peal, by date.`,
          ]
        : []),
      "",
    ].join("\n")
  );
};
