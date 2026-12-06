// Checks Peal's crawl readiness and machine-readable outputs: robots.txt
// across site, docs, and web; sitemap.xml; llms.txt; llms-full.txt;
// Markdown mirrors (/index.md, /pricing.md, /agents.md); and RFC 9727
// /.well-known/api-catalog. Every price and platform fact is verified
// against peal-contract and pricing.ts.
import { readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";
import {
  accountsMonthly,
  defaultApiRequestsPerMinute,
  freeAccountsOf,
  pricingExamples,
  rateCard,
} from "peal-contract/rate-card";
import { indexable } from "peal-ui/lib/site/links";
import { siteEntries } from "peal-ui/lib/site/platforms";
import { describe, expect, it } from "vitest";

import { messages } from "../src/i18n/messages.ts";
import {
  agentsMarkdown,
  apiCatalogJson,
  defaultSiteOrigin,
  indexMarkdown,
  llmsFullTxt,
  llmsTxt,
  pricingMarkdown,
  siteSitemapRoutes,
  sitemapXml,
} from "../src/machine-readable.ts";
import { pricingPage } from "../src/pricing.ts";

const repoRoot = path.join(import.meta.dirname, "../..");

const readText = (relativePath: string) =>
  readFileSync(path.join(repoRoot, relativePath), "utf-8");

const requiredAiBots = [
  "OAI-SearchBot",
  "ChatGPT-User",
  "Claude-SearchBot",
  "Claude-User",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
] as const;

describe("robots.txt and indexability", () => {
  it("enables public indexing for peal.social and docs.peal.social", () => {
    expect(indexable).toBe(true);
  });

  it("allows search and user-triggered AI bots with Content-Signal and Sitemaps on peal-site", () => {
    const robots = readText("peal-site/public/robots.txt");

    for (const bot of requiredAiBots) {
      expect(robots).toContain(`User-agent: ${bot}`);
    }

    expect(robots).toContain(
      "Content-Signal: search=yes, ai-train=yes, ai-input=yes"
    );
    expect(robots).toContain("Disallow: /_emdash/");
    expect(robots).toContain("Disallow: /api/");
    expect(robots).toContain("Disallow: /auth/");
    expect(robots).toContain("Disallow: /callback/");
    expect(robots).toContain("Sitemap: https://peal.social/sitemap.xml");
    expect(robots).toContain("Sitemap: https://peal.social/blog/sitemap.xml");
    expect(robots).toContain("Sitemap: https://docs.peal.social/sitemap.xml");
  });

  it("allows AI bots with Content-Signal and Sitemap on peal-docs", () => {
    const robots = readText("peal-docs/public/robots.txt");

    for (const bot of requiredAiBots) {
      expect(robots).toContain(`User-agent: ${bot}`);
    }

    expect(robots).toContain(
      "Content-Signal: search=yes, ai-train=yes, ai-input=yes"
    );
    expect(robots).toContain("Sitemap: https://docs.peal.social/sitemap.xml");
  });

  it("disallows indexing of the private web app in peal-web", () => {
    const robots = readText("peal-web/public/robots.txt");

    expect(robots).toContain("User-agent: *");
    expect(robots).toContain("Disallow: /");
  });
});

describe("machine-readable endpoints", () => {
  it("generates a valid sitemap.xml with EN and FR alternates and lastmod", () => {
    const xml = sitemapXml(
      defaultSiteOrigin,
      siteSitemapRoutes("2026-12-01", { privacy: "2026-11-15" })
    );

    expect(xml).toContain("<loc>https://peal.social/</loc>");
    expect(xml).toContain("<loc>https://peal.social/fr/</loc>");
    expect(xml).toContain("<loc>https://peal.social/pricing/</loc>");
    expect(xml).toContain("<loc>https://peal.social/fr/pricing/</loc>");
    expect(xml).toContain("<loc>https://peal.social/changelog/</loc>");
    expect(xml).toContain("<lastmod>2026-12-01</lastmod>");
    expect(xml).toContain("<lastmod>2026-11-15</lastmod>");
    expect(xml).toContain('hreflang="en"');
    expect(xml).toContain('hreflang="fr"');
    expect(xml).toContain('hreflang="x-default"');
  });

  it("keeps /pricing.md synchronized with peal-contract/rate-card and pricing.ts", () => {
    const md = pricingMarkdown(defaultSiteOrigin);
    const page = pricingPage("en", messages("en").pricing);

    expect(md).toContain(
      `first ${freeAccountsOf(rateCard)} connected accounts are free`
    );
    expect(md).toContain(
      `${rateCard.apiRequestsPerMinute.withoutPaymentMethod} requests/minute`
    );
    expect(md).toContain(`${defaultApiRequestsPerMinute} req/min`);
    expect(md).toContain(page.partMonth.text);

    for (const [index, accounts] of pricingExamples.fullMonths.entries()) {
      const example = page.examples[index];
      const cents = accountsMonthly(accounts);

      expect(md).toContain(`| ${example?.accounts} |`);

      if (cents > 0 && example?.price !== null && example !== undefined) {
        expect(md).toContain(example.price.excluded);
      }
    }
  });

  it("generates /llms.txt and /llms-full.txt linking changelog RSS, API catalog, and OpenAPI", () => {
    const changelog = [
      {
        date: "2026-12-01",
        slug: "sample-release",
        summary: "Synthetic test entry.",
        title: "Sample release",
      },
    ];

    const txt = llmsTxt(defaultSiteOrigin, changelog);
    const full = llmsFullTxt(defaultSiteOrigin, changelog);

    expect(txt).toContain("# Peal");
    expect(txt).toContain("Apache-2.0");
    expect(txt).toContain("https://peal.social/pricing.md");
    expect(txt).toContain("https://peal.social/index.md");
    expect(txt).toContain("https://peal.social/agents.md");
    expect(txt).toContain("https://peal.social/.well-known/api-catalog");
    expect(txt).toContain("https://peal.social/openapi.json");
    expect(txt).toContain("https://peal.social/changelog/rss.xml");
    expect(txt).toContain("Sample release");

    for (const entry of siteEntries) {
      expect(txt).toContain(entry.name);
    }

    expect(full).toContain("# Peal Pricing");
    expect(full).toContain("# Peal for AI Agents");
  });

  it("generates /index.md, /agents.md, and RFC 9727 /.well-known/api-catalog", () => {
    const homeMd = indexMarkdown(defaultSiteOrigin);
    const agentMd = agentsMarkdown(defaultSiteOrigin);

    const CatalogSchema = Schema.Struct({
      linkset: Schema.Array(Schema.Struct({ anchor: Schema.String })),
    });

    const catalog = Schema.decodeUnknownSync(CatalogSchema)(
      JSON.parse(apiCatalogJson(defaultSiteOrigin))
    );

    expect(homeMd).toContain("https://peal.social/openapi.json");
    expect(agentMd).toContain("https://app.peal.social/api/mcp");
    expect(agentMd).toContain("workspace:publish");
    expect(catalog.linkset.map((item) => item.anchor)).toStrictEqual([
      "https://app.peal.social/api/v1",
      "https://app.peal.social/api/mcp",
    ]);
  });
});
