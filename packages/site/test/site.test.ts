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
      path.join(siteRoot, "src/content/docs/environment-variables.mdx"),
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

    const codeTabsSource = readFileSync(
      path.join(siteRoot, "src/components/primitives/code-tabs.astro"),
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

    // Code tabs implement roving tabindex and ArrowLeft/ArrowRight/Home/End navigation
    expect(codeTabsSource).toContain('tabindex={isFirst ? "0" : "-1"}');
    expect(codeTabsSource).toContain("button.tabIndex = isSelected ? 0 : -1");
    expect(codeTabsSource).toContain("ArrowLeft");
    expect(codeTabsSource).toContain("ArrowRight");
    expect(codeTabsSource).toContain("Home");
    expect(codeTabsSource).toContain("End");
  });

  it("preserves table accessibility, self-hosting Postgres defaults, SEO metadata, AI endpoints, blog, and changelog routes", () => {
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
      path.join(siteRoot, "src/content/docs/self-hosting.mdx"),
      "utf-8"
    );

    expect(selfHostSource).toContain("POSTGRES_PASSWORD=");
    expect(selfHostSource).toContain("chmod 600 .env");
    expect(selfHostSource).toContain("RESEND_API_KEY");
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

    expect(existsSync(path.join(siteRoot, "src/content.config.ts"))).toBe(true);
    expect(existsSync(path.join(siteRoot, "src/pages/404.astro"))).toBe(true);
    expect(existsSync(path.join(siteRoot, "public/robots.txt"))).toBe(true);
    expect(existsSync(path.join(siteRoot, "public/_headers"))).toBe(true);
    expect(existsSync(path.join(siteRoot, "public/_redirects"))).toBe(true);
    expect(existsSync(path.join(siteRoot, "src/pages/llms.txt.ts"))).toBe(true);
    expect(existsSync(path.join(siteRoot, "src/pages/llms-full.txt.ts"))).toBe(
      true
    );
    expect(existsSync(path.join(siteRoot, "src/pages/blog/index.astro"))).toBe(
      true
    );
    expect(existsSync(path.join(siteRoot, "src/pages/blog/[slug].astro"))).toBe(
      true
    );
    expect(
      existsSync(path.join(siteRoot, "src/pages/blog/category/[cat].astro"))
    ).toBe(true);
    expect(
      existsSync(path.join(siteRoot, "src/pages/changelog/[slug].astro"))
    ).toBe(true);

    const robotsTxt = readFileSync(
      path.join(siteRoot, "public/robots.txt"),
      "utf-8"
    );

    expect(robotsTxt).toContain(
      "Sitemap: https://peal.social/sitemap-index.xml"
    );

    const headersFile = readFileSync(
      path.join(siteRoot, "public/_headers"),
      "utf-8"
    );

    expect(headersFile).toContain("Content-Type: text/markdown; charset=utf-8");
    expect(headersFile).toContain("X-Robots-Tag: noindex");

    const pkgSource = readFileSync(
      path.join(siteRoot, "package.json"),
      "utf-8"
    );

    const indexTsSource = readFileSync(
      path.join(siteRoot, "src/index.ts"),
      "utf-8"
    );

    expect(pkgSource.toLowerCase()).toContain("blog");
    expect(indexTsSource.toLowerCase()).toContain("blog");
    expect(indexTsSource).not.toContain("Phase 8");
  });

  it("renders built static site pages, AI-native endpoints, feeds, and sitemap with strict invariants", () => {
    const mcpHtmlPath = path.join(siteRoot, "dist/docs/mcp/index.html");

    if (!existsSync(mcpHtmlPath)) {
      return;
    }

    // Dev workbench must never leak into production dist/
    expect(existsSync(path.join(siteRoot, "dist/dev"))).toBe(false);

    // Built homepage renders roving tabindex tablist (via CodeTabs SDK switcher)
    const builtIndexHtml = readFileSync(
      path.join(siteRoot, "dist/index.html"),
      "utf-8"
    );

    expect(builtIndexHtml).toContain('role="tablist"');
    expect(builtIndexHtml).toContain('tabindex="0"');
    expect(builtIndexHtml).toContain('tabindex="-1"');

    // Single active nav link on /docs/mcp inside Dub-Monitor mega navbar
    const mcpHtml = readFileSync(mcpHtmlPath, "utf-8");

    const desktopNav =
      /<nav aria-label="Primary navigation"[\s\S]*?<\/nav>/u.exec(mcpHtml);

    expect(desktopNav).not.toBeNull();

    const activeLinks = [
      ...(desktopNav?.[0] ?? "").matchAll(
        /<a\b[^>]*href="(?<href>[^"]+)"[^>]*aria-current="page"/gu
      ),
    ].map((match) => match.groups?.["href"]);

    expect(activeLinks).toStrictEqual(["/docs/mcp"]);
    expect(mcpHtml).toContain('type="text/markdown"');
    expect(mcpHtml).toContain('href="/docs/mcp.md"');

    // Dedicated Pricing and Legal pages exist in built dist/
    expect(existsSync(path.join(siteRoot, "dist/pricing/index.html"))).toBe(
      true
    );
    expect(existsSync(path.join(siteRoot, "dist/legal/index.html"))).toBe(true);
    expect(
      existsSync(path.join(siteRoot, "dist/legal/privacy-policy/index.html"))
    ).toBe(true);
    expect(
      existsSync(path.join(siteRoot, "dist/legal/terms-of-service/index.html"))
    ).toBe(true);
    expect(
      existsSync(path.join(siteRoot, "dist/legal/data-deletion/index.html"))
    ).toBe(true);
    expect(
      existsSync(path.join(siteRoot, "dist/legal/cookie-policy/index.html"))
    ).toBe(true);
    expect(
      existsSync(path.join(siteRoot, "dist/legal/security/index.html"))
    ).toBe(true);

    // Cloudflare Workers Static Assets _redirects copied into dist/ without shadowing HTML files
    const builtRedirects = readFileSync(
      path.join(siteRoot, "dist/_redirects"),
      "utf-8"
    );

    expect(builtRedirects).toContain("/privacy /legal/privacy-policy/ 301");
    expect(builtRedirects).toContain("/privacy/ /legal/privacy-policy/ 301");
    expect(builtRedirects).toContain("/terms /legal/terms-of-service/ 301");
    expect(builtRedirects).toContain("/terms/ /legal/terms-of-service/ 301");
    expect(builtRedirects).toContain(
      "/data-deletion /legal/data-deletion/ 301"
    );
    expect(builtRedirects).toContain(
      "/data-deletion/ /legal/data-deletion/ 301"
    );
    expect(existsSync(path.join(siteRoot, "dist/privacy/index.html"))).toBe(
      false
    );
    expect(existsSync(path.join(siteRoot, "dist/terms/index.html"))).toBe(
      false
    );
    expect(
      existsSync(path.join(siteRoot, "dist/data-deletion/index.html"))
    ).toBe(false);

    // Legal hub & Meta/Threads Data Deletion instructions page invariants
    const legalHubHtml = readFileSync(
      path.join(siteRoot, "dist/legal/index.html"),
      "utf-8"
    );

    const dataDeletionHtml = readFileSync(
      path.join(siteRoot, "dist/legal/data-deletion/index.html"),
      "utf-8"
    );

    expect(legalHubHtml).toContain('href="/legal/data-deletion"');
    expect(dataDeletionHtml).toContain("Facebook");
    expect(dataDeletionHtml).toContain("Instagram");
    expect(dataDeletionHtml).toContain("Threads");
    expect(dataDeletionHtml).toContain("Meta Ads");
    expect(dataDeletionHtml).toContain("privacy@peal.social");
    expect(dataDeletionHtml).toContain("peal-deletion-status");

    // Google & YouTube OAuth Verification disclosures on both homepage and Privacy Policy
    const privacyHtml = readFileSync(
      path.join(siteRoot, "dist/legal/privacy-policy/index.html"),
      "utf-8"
    );

    const termsHtml = readFileSync(
      path.join(siteRoot, "dist/legal/terms-of-service/index.html"),
      "utf-8"
    );

    const requiredGoogleUrls = [
      "https://developers.google.com/terms/api-services-user-data-policy",
      "https://www.googleapis.com/auth/youtube.upload",
      "https://www.googleapis.com/auth/youtube.readonly",
      "https://www.googleapis.com/auth/adwords",
      "https://www.youtube.com/t/terms",
      "https://policies.google.com/privacy",
      "https://myaccount.google.com/permissions",
    ];

    for (const token of requiredGoogleUrls) {
      expect(builtIndexHtml).toContain(token);
      expect(privacyHtml).toContain(token);
    }

    expect(builtIndexHtml).not.toContain("youtubeAnalytics_v2");
    expect(privacyHtml).not.toContain("youtubeAnalytics_v2");
    expect(termsHtml).toContain("https://www.youtube.com/t/terms");

    // 404 keeps noindex and omits canonical & og:url
    const notFoundHtml = readFileSync(
      path.join(siteRoot, "dist/404.html"),
      "utf-8"
    );

    expect(notFoundHtml).toContain('name="robots" content="noindex"');
    expect(notFoundHtml).not.toContain('rel="canonical"');
    expect(notFoundHtml).not.toContain('property="og:url"');

    // Markdown/MDX tables are wrapped 1:1 in .docs-table-wrap statically at build time
    for (const relHtml of [
      "dist/docs/environment-variables/index.html",
      "dist/docs/platforms/index.html",
      "dist/docs/sdk-and-api/index.html",
    ]) {
      const html = readFileSync(path.join(siteRoot, relHtml), "utf-8");
      const tables = html.match(/<table\b/gu)?.length ?? 0;
      const wrappers = html.match(/class="docs-table-wrap"/gu)?.length ?? 0;

      expect(tables).toBeGreaterThan(0);
      expect(wrappers).toBe(tables);
    }

    // Static AI-native endpoints, search index, feeds, blog, changelog, and sitemap
    const llmsTxt = readFileSync(path.join(siteRoot, "dist/llms.txt"), "utf-8");

    expect(llmsTxt).toContain("https://api.peal.social/api/mcp");
    expect(llmsTxt).toContain("https://api.peal.social/openapi.json");
    expect(llmsTxt).toContain("HumanSessionRequired");
    expect(llmsTxt).toContain("https://peal.social/docs/mcp.md");
    expect(llmsTxt).toContain("https://peal.social/blog/");

    const llmsFullTxt = readFileSync(
      path.join(siteRoot, "dist/llms-full.txt"),
      "utf-8"
    );

    expect(llmsFullTxt).toContain(
      "> Documentation Index: https://peal.social/llms.txt"
    );
    expect(llmsFullTxt).toContain("POSTGRES_PASSWORD");

    for (const mdPath of [
      "dist/docs/mcp.md",
      "dist/docs/environment-variables.md",
      "dist/blog/introducing-peal-v2-control-plane.md",
      "dist/changelog/v2-0-0-peal-v2-clean-slate-launch.md",
    ]) {
      const md = readFileSync(path.join(siteRoot, mdPath), "utf-8");

      expect(md).toContain(
        "> Documentation Index: https://peal.social/llms.txt"
      );
    }

    const searchIndexRaw = readFileSync(
      path.join(siteRoot, "dist/search-index.json"),
      "utf-8"
    );

    expect(searchIndexRaw).toContain('"POSTGRES_PASSWORD"');
    expect(searchIndexRaw).toContain('"Peal_ProposeAdChange_send"');
    expect(searchIndexRaw).toContain('"client.ads (SDK & HTTP API)"');
    expect(searchIndexRaw).toContain(
      '"/blog/introducing-peal-v2-control-plane"'
    );
    expect(searchIndexRaw).toContain(
      '"/changelog/v2-0-0-peal-v2-clean-slate-launch"'
    );

    // Blog, Changelog [slug], RSS, JSON Feed, and Sitemap exist in dist/
    expect(existsSync(path.join(siteRoot, "dist/blog/index.html"))).toBe(true);
    expect(
      existsSync(
        path.join(
          siteRoot,
          "dist/blog/introducing-peal-v2-control-plane/index.html"
        )
      )
    ).toBe(true);
    expect(
      existsSync(path.join(siteRoot, "dist/blog/category/releases/index.html"))
    ).toBe(true);
    expect(
      existsSync(
        path.join(
          siteRoot,
          "dist/changelog/v2-0-0-peal-v2-clean-slate-launch/index.html"
        )
      )
    ).toBe(true);

    const blogRss = readFileSync(
      path.join(siteRoot, "dist/blog/rss.xml"),
      "utf-8"
    );

    expect(blogRss).toContain("<rss");
    expect(blogRss).toContain("introducing-peal-v2-control-plane");

    const changelogFeedJson = readFileSync(
      path.join(siteRoot, "dist/changelog/feed.json"),
      "utf-8"
    );

    expect(changelogFeedJson).toContain("https://jsonfeed.org/version/1.1");
    expect(changelogFeedJson).toContain("v2.0.0");

    const sitemapIndex = readFileSync(
      path.join(siteRoot, "dist/sitemap-index.xml"),
      "utf-8"
    );

    expect(sitemapIndex).toContain("sitemap-0.xml");
  });
});
