import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import {
  formatUsdCents,
  marketingAdNetworks,
  marketingPlatformSpecs,
  marketingPricingCards,
  pealMediaUploadLimits,
  planRateCard,
} from "@peal/ui/marketing";

const siteRoot = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(siteRoot, "../..");

describe("@peal/site documentation and marketing invariants", () => {
  it("documents every environment variable declared in ServerConfig.ts", () => {
    const serverConfigSource = readFileSync(
      path.join(repoRoot, "packages/server/src/config/ServerConfig.ts"),
      "utf-8"
    );

    const envDocsSource = readFileSync(
      path.join(siteRoot, "src/pages/docs/environment-variables.mdx"),
      "utf-8"
    );

    const declaredVars = [
      ...serverConfigSource.matchAll(
        /(?:Config\.(?:String|Redacted|Boolean|Int)|optionalNonEmpty(?:String|Redacted))\("(?<name>[A-Z0-9_]+)"\)/gu
      ),
    ].map((match) => match.groups?.["name"] ?? "");

    expect(declaredVars.length).toBeGreaterThanOrEqual(24);

    const undocumented = declaredVars.filter(
      (varName) => !envDocsSource.includes(`\`${varName}\``)
    );

    expect(undocumented).toStrictEqual([]);
  });

  it("exposes all 8 social platforms, 2 paid ads networks, and 5 flat USD tiers from @peal/ui/marketing", () => {
    expect(marketingPlatformSpecs.map((spec) => spec.id)).toStrictEqual([
      "linkedin",
      "x",
      "instagram",
      "facebook",
      "tiktok",
      "youtube",
      "threads",
      "bluesky",
    ]);
    expect(marketingAdNetworks.map((net) => net.id)).toStrictEqual([
      "meta",
      "google",
    ]);
    expect(marketingPricingCards.map((plan) => plan.priceLabel)).toStrictEqual([
      "$0/mo",
      "$29/mo",
      "$49/mo",
      "$99/mo",
      "$0 forever",
    ]);
  });

  it("aligns marketing pricing cards and upload caps with @peal/shared/Pricing and MediaStorage", () => {
    for (const card of marketingPricingCards) {
      const rate = planRateCard[card.tier];

      if (card.tier === "selfHosted") {
        expect(card.priceLabel).toBe("$0 forever");
      } else {
        const expectedPrice = `${formatUsdCents(rate.monthlyPriceUsdCents)}/mo`;
        expect(card.priceLabel).toBe(expectedPrice);

        if (rate.monthlyPriceUsdCents > 0) {
          expect(card.ctaLabel).toContain(expectedPrice);
          expect(card.ctaHref).toBe(
            `https://app.peal.social/onboarding/welcome?plan=${card.tier}`
          );
        }
      }
    }

    const mediaStorageSource = readFileSync(
      path.join(repoRoot, "packages/server/src/media/MediaStorage.ts"),
      "utf-8"
    );

    expect(mediaStorageSource).toContain(
      `MAX_IMAGE_BYTES = ${String(pealMediaUploadLimits.imageMb)} * 1024 * 1024`
    );
    expect(mediaStorageSource).toContain(
      `MAX_PDF_BYTES = ${String(pealMediaUploadLimits.pdfMb)} * 1024 * 1024`
    );
    expect(mediaStorageSource).toContain(
      "MAX_VIDEO_BYTES = 1024 * 1024 * 1024"
    );
    expect(pealMediaUploadLimits.videoGb).toBe(1);

    const youtubeSpec = marketingPlatformSpecs.find(
      (spec) => spec.id === "youtube"
    );

    expect(youtubeSpec?.notes).toContain("1 GB");
    expect(youtubeSpec?.notes).not.toContain("256 GB");
  });

  it("keeps homepage SDK snippets runnable and preview tabs keyboard-accessible", () => {
    const indexSource = readFileSync(
      path.join(siteRoot, "src/pages/index.astro"),
      "utf-8"
    );

    // `controller` must be declared before referencing `controller.signal`
    const declPos = indexSource.indexOf(
      "const controller = new AbortController()"
    );

    const usePos = indexSource.indexOf("controller.signal");

    expect(declPos).toBeGreaterThan(-1);
    expect(usePos).toBeGreaterThan(declPos);

    // Python snippet uses Fern snake_case TypedDict keys
    expect(indexSource).toContain('"workspace_id": "ws_northstar"');
    expect(indexSource).toContain('"proposed_daily_budget_cents": 15000');

    // Preview tabs implement roving tabindex and ArrowLeft/ArrowRight/Home/End navigation
    expect(indexSource).toContain('tabindex="0"');
    expect(indexSource).toContain('tabindex="-1"');
    expect(indexSource).toContain("ArrowLeft");
    expect(indexSource).toContain("ArrowRight");
    expect(indexSource).toContain("Home");
    expect(indexSource).toContain("End");
  });

  it("preserves table accessibility, self-hosting Postgres defaults, SEO metadata, and 404/robots/llms files", () => {
    const cssSource = readFileSync(
      path.join(siteRoot, "src/styles/site.css"),
      "utf-8"
    );

    const tableRuleMatch = /\.docs-prose\s+table\s*\{(?<body>[^}]*)\}/u.exec(
      cssSource
    );

    expect(tableRuleMatch).not.toBeNull();
    expect(tableRuleMatch?.groups?.["body"] ?? "").not.toContain(
      "display: block"
    );
    expect(cssSource).toContain(".docs-table-wrap");

    const selfHostSource = readFileSync(
      path.join(siteRoot, "src/pages/docs/self-hosting.mdx"),
      "utf-8"
    );

    expect(selfHostSource).toContain("export POSTGRES_PASSWORD=");
    expect(selfHostSource).toMatch(
      /pg_dump -U "\$\{POSTGRES_USER:-peal\}" "\$\{POSTGRES_DB:-peal\}"/u
    );

    const headerSource = readFileSync(
      path.join(siteRoot, "src/components/site-header.astro"),
      "utf-8"
    );

    expect(headerSource).toContain("aria-current");
    expect(headerSource).toContain("Escape");
    expect(headerSource).toContain("data-mobile-menu");

    const layoutSource = readFileSync(
      path.join(siteRoot, "src/layouts/base-layout.astro"),
      "utf-8"
    );

    expect(layoutSource).toContain('rel="canonical"');
    expect(layoutSource).toContain('property="og:url"');
    expect(layoutSource).toContain('name="twitter:card"');
    expect(layoutSource).toContain('content="noindex"');

    expect(existsSync(path.join(siteRoot, "src/pages/404.astro"))).toBe(true);
    expect(existsSync(path.join(siteRoot, "public/robots.txt"))).toBe(true);
    expect(existsSync(path.join(siteRoot, "public/llms.txt"))).toBe(true);

    const pkgSource = readFileSync(
      path.join(siteRoot, "package.json"),
      "utf-8"
    );

    const indexTsSource = readFileSync(
      path.join(siteRoot, "src/index.ts"),
      "utf-8"
    );

    expect(pkgSource.toLowerCase()).not.toContain("blog");
    expect(indexTsSource.toLowerCase()).not.toContain("blog");
    expect(indexTsSource).not.toContain("Phase 8");
  });

  it("renders built static site pages without double-highlighting /docs/mcp", () => {
    const mcpHtmlPath = path.join(siteRoot, "dist/docs/mcp/index.html");

    if (!existsSync(mcpHtmlPath)) {
      return;
    }

    const mcpHtml = readFileSync(mcpHtmlPath, "utf-8");

    const desktopNav =
      /<nav aria-label="Primary navigation"[\s\S]*?<\/nav>/u.exec(mcpHtml);

    expect(desktopNav).not.toBeNull();

    const activeLinks = [
      ...(desktopNav?.[0] ?? "").matchAll(
        /aria-current="page"[^>]*>(?<label>[^<]+)</gu
      ),
    ].map((match) => match.groups?.["label"]?.trim());

    expect(activeLinks).toStrictEqual(["MCP &amp; SDKs"]);

    const notFoundHtml = readFileSync(
      path.join(siteRoot, "dist/404.html"),
      "utf-8"
    );

    expect(notFoundHtml).toContain('name="robots" content="noindex"');
    expect(notFoundHtml).not.toContain('rel="canonical"');
    expect(notFoundHtml).not.toContain('property="og:url"');

    // Markdown/MDX tables are wrapped in .docs-table-wrap statically at build time (zero JS / zero double-wrap)
    const envVarsHtml = readFileSync(
      path.join(siteRoot, "dist/docs/environment-variables/index.html"),
      "utf-8"
    );

    const envTables = envVarsHtml.match(/<table\b/gu)?.length ?? 0;

    const envWrappers =
      envVarsHtml.match(/class="docs-table-wrap"/gu)?.length ?? 0;

    expect(envTables).toBeGreaterThan(0);
    expect(envWrappers).toBe(envTables);

    const platformsHtml = readFileSync(
      path.join(siteRoot, "dist/docs/platforms/index.html"),
      "utf-8"
    );

    const platformTables = platformsHtml.match(/<table\b/gu)?.length ?? 0;

    const platformWrappers =
      platformsHtml.match(/class="docs-table-wrap"/gu)?.length ?? 0;

    expect(platformTables).toBe(1);
    expect(platformWrappers).toBe(1);
  });
});
