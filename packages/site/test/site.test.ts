import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import {
  formatUsdCents,
  marketingAdNetworks,
  marketingPlatformSpecs,
  marketingPricingCards,
  pealMediaUploadLimits,
  planRateCard,
} from "@peal/ui/marketing";
import { Schema } from "effect";

import { cleanRawMarkdown } from "../src/lib/agent-markdown.ts";
import {
  ANALYTICS_CHOICE_DAYS,
  decodeAnalyticsChoice,
  encodeAnalyticsChoice,
} from "../src/lib/analytics-choice.ts";
import {
  mcpToolCount,
  planComparisonRows,
  tearModelCount,
  tlaSpecCount,
  z3ProofSuiteCount,
} from "../src/lib/marketing-data.ts";
import { pricingMarkdown } from "../src/lib/pricing-markdown.ts";
import {
  classifyDocsSearchSection,
  normalizeSearchSection,
} from "../src/lib/search-index.ts";
import { canMeasure, GA4_MEASUREMENT_ID } from "../src/lib/site-analytics.ts";
import {
  CHAT_COOKIE_DAYS,
  chatButtonAfter,
  hasConversation,
} from "../src/lib/support-chat.ts";

const SearchIndexResponseSchema = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      description: Schema.String,
      href: Schema.String,
      section: Schema.String,
      title: Schema.String,
    })
  ),
});

const decodeSearchIndex = Schema.decodeUnknownSync(
  Schema.fromJsonString(SearchIndexResponseSchema)
);

const siteRoot = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(siteRoot, "../..");

const extractRegexKeys = (source: string, pattern: RegExp): string[] =>
  [...source.matchAll(pattern)].flatMap((match) => {
    const key = match.groups?.["key"] ?? "";

    return key.length > 0 ? [key] : [];
  });

const collectSyncKeys = (dir: string): string[] => {
  const found: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      found.push(...collectSyncKeys(fullPath));
    } else if (entry.name.endsWith(".astro") || entry.name.endsWith(".mdx")) {
      const content = readFileSync(fullPath, "utf-8");

      for (const match of content.matchAll(/\bsyncKey="(?<key>[^"]+)"/gu)) {
        const syncKey = match.groups?.["key"] ?? "";

        if (syncKey.length > 0) {
          found.push(`peal:tabs:${syncKey}`);
        }
      }
    }
  }

  return found;
};

const normalizeMarkupText = (source: string): string =>
  source
    .replaceAll(/\{\s*" "\s*\}/gu, " ")
    .replaceAll("&nbsp;", " ")
    .replaceAll(/<[^>]+>/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();

const readRepo = (relPath: string): string =>
  readFileSync(path.join(repoRoot, relPath), "utf-8");

const splitDescriptorScopes = (raw: string): string[] =>
  raw
    .split(/[\s,]+/u)
    .flatMap((token) =>
      token.length > 0
        ? [token.replace("https://www.googleapis.com/auth/", "")]
        : []
    );

const STORAGE_ACCESS_RE =
  /(?:localStorage|sessionStorage)\??\.(?:getItem|setItem|removeItem|clear)|globalThis\.(?:localStorage|sessionStorage)|document\.cookie\s*=(?!=)/u;

const collectUnexpectedStorageFiles = (
  dir: string,
  allowedFiles: ReadonlySet<string>
): string[] => {
  const unexpected: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      unexpected.push(...collectUnexpectedStorageFiles(fullPath, allowedFiles));
    } else if (
      (entry.name.endsWith(".ts") ||
        entry.name.endsWith(".tsx") ||
        entry.name.endsWith(".astro")) &&
      !allowedFiles.has(fullPath)
    ) {
      const content = readFileSync(fullPath, "utf-8");

      if (STORAGE_ACCESS_RE.test(content)) {
        unexpected.push(path.relative(repoRoot, fullPath));
      }
    }
  }

  return unexpected;
};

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

  it("never presents an empty X allowance as an included one", () => {
    expect(planRateCard.free.includedMonthlyStandardXPosts).toBe(0);

    const free = marketingPricingCards.find((card) => card.tier === "free");

    expect(free?.highlights).toContain(
      "X posts with your own X app (none included)"
    );

    expect(free?.description).toContain("X with your own X app");

    const row = planComparisonRows.find(
      (item) => item.feature === "X posts per month"
    );

    expect(row?.values).toStrictEqual([
      "With your own X app",
      "200",
      "500",
      "1,000",
      "With your own X app",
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
            `https://app.peal.social/signup?plan=${card.tier}`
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

    expect(youtubeSpec?.notes).toContain(
      `${String(pealMediaUploadLimits.binaryUploadVideoMb)} MB`
    );
    expect(youtubeSpec?.notes).not.toContain("256 GB");
    expect(youtubeSpec?.notes).not.toContain("1 GB");
  });

  it("keeps code tabs keyboard-accessible", () => {
    const codeTabsSource = readFileSync(
      path.join(siteRoot, "src/components/primitives/code-tabs.astro"),
      "utf-8"
    );

    // Code tabs implement roving tabindex and ArrowLeft/ArrowRight/Home/End navigation
    expect(codeTabsSource).toContain('tabindex={isFirst ? "0" : "-1"}');
    expect(codeTabsSource).toContain("button.tabIndex = isSelected ? 0 : -1");
    expect(codeTabsSource).toContain("ArrowLeft");
    expect(codeTabsSource).toContain("ArrowRight");
    expect(codeTabsSource).toContain("Home");
    expect(codeTabsSource).toContain("End");
  });

  it("keeps the Connect Peal menu in step with the docs it links to", () => {
    const menu = readRepo(
      "packages/site/src/components/primitives/connect-peal-menu.astro"
    );

    // Headings get their address the way Astro gives it: lower case, with dashes for spaces.
    const headingIds = [
      ...readRepo("packages/site/src/content/docs/mcp.mdx").matchAll(
        /^#{2,3} (?<text>.+)$/gmu
      ),
    ].map((match) =>
      (match.groups?.["text"] ?? "")
        .toLowerCase()
        .replaceAll(/[^\p{L}\p{N} -]/gu, "")
        .replaceAll(" ", "-")
    );

    const anchors = [...menu.matchAll(/"\/docs\/mcp#(?<id>[^"]+)"/gu)].map(
      (match) => match.groups?.["id"] ?? ""
    );

    expect(anchors.length).toBeGreaterThan(0);

    for (const id of anchors) {
      expect(headingIds).toContain(id);
    }

    const setupPrompt =
      /const setupPrompt =\s+"(?<prompt>[^"]+)"/u.exec(menu)?.groups?.[
        "prompt"
      ] ?? "";

    expect(setupPrompt.length).toBeGreaterThan(0);
    expect(
      readRepo("packages/site/src/content/docs/agent-quickstart.mdx")
    ).toContain(setupPrompt);
  });

  it("takes the MCP tool names and count on the home page from the server's allowlist", () => {
    const apiSource = readRepo("packages/domain/src/Apis.api.ts");

    const allowlist =
      /export const pealMcpExpose = \[(?<items>[\s\S]*?)\]/u.exec(apiSource)
        ?.groups?.["items"] ?? "";

    const toolNames = [...allowlist.matchAll(/"(?<name>[^"]+)"/gu)].map(
      (match) => {
        const name = match.groups?.["name"] ?? "";

        return name.endsWith(".get")
          ? `Peal_${name.replace(".get", "_get")}`
          : `Peal_${name}_send`;
      }
    );

    expect(toolNames).toHaveLength(mcpToolCount);

    const showcase = readRepo(
      "packages/site/src/components/showcase/agent-terminal.astro"
    );

    const shown = [...showcase.matchAll(/Peal_\w+/gu)].map(([name]) => name);

    expect(shown.length).toBeGreaterThan(0);
    expect(shown.filter((name) => !toolNames.includes(name))).toStrictEqual([]);
  });

  it("gives agents the same plans and prices as the pricing page", () => {
    const pricingMd = pricingMarkdown("https://peal.social");

    for (const card of marketingPricingCards) {
      expect(pricingMd).toContain(`**${card.name}** (${card.priceLabel})`);
    }

    expect(readRepo("packages/site/src/pages/llms.txt.ts")).toContain(
      "/pricing.md"
    );
  });

  it("shows every feature on every plan", () => {
    const connectRow = planComparisonRows.find(
      (row) => row.feature === "Links for clients to connect their accounts"
    );

    const adsRow = planComparisonRows.find(
      (row) => row.feature === "Ad changes, with owner approval and rollback"
    );

    expect(connectRow?.values).toStrictEqual([true, true, true, true, true]);
    expect(adsRow?.values).toStrictEqual([true, true, true, true, true]);

    for (const card of marketingPricingCards) {
      expect(card.highlights).toContain(
        "Ad changes with owner approval and rollback"
      );
      expect(card.highlights).toContain(
        "Links for clients to connect their accounts"
      );
    }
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

    const operateSource = readFileSync(
      path.join(siteRoot, "src/content/docs/self-hosting/operate.mdx"),
      "utf-8"
    );

    expect(operateSource).toMatch(
      /pg_dump -U "\$\{POSTGRES_USER:-peal\}" "\$\{POSTGRES_DB:-peal\}"/u
    );

    const headerSource = readFileSync(
      path.join(siteRoot, "src/components/site-header.astro"),
      "utf-8"
    );

    expect(
      readRepo("packages/site/src/components/header/nav-link.astro")
    ).toContain("aria-current");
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
    expect(existsSync(path.join(siteRoot, "src/pages/robots.txt.ts"))).toBe(
      true
    );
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
      path.join(siteRoot, "src/pages/robots.txt.ts"),
      "utf-8"
    );

    expect(robotsTxt).toContain("sitemap-index.xml");
    expect(robotsTxt).toContain("Content-Signal:");

    const headersFile = readFileSync(
      path.join(siteRoot, "public/_headers"),
      "utf-8"
    );

    expect(headersFile).toContain("X-Frame-Options: DENY");
    expect(headersFile).toContain("X-Content-Type-Options: nosniff");
    expect(headersFile).toContain(
      "Referrer-Policy: strict-origin-when-cross-origin"
    );
    expect(headersFile).toContain(
      "Permissions-Policy: camera=(), microphone=(), geolocation=()"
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

    for (const forbidden of [
      "Elena Vance",
      "Marcus Reid",
      "Priya Nair",
      "Tomas Lindholm",
      "Northstar Studio",
      "99.4%",
    ]) {
      expect(builtIndexHtml).not.toContain(forbidden);
    }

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
      existsSync(path.join(siteRoot, "dist/legal/legal-notice/index.html"))
    ).toBe(true);
    expect(
      existsSync(path.join(siteRoot, "dist/legal/privacy-policy/index.html"))
    ).toBe(true);
    expect(
      existsSync(path.join(siteRoot, "dist/legal/terms-of-service/index.html"))
    ).toBe(true);
    expect(existsSync(path.join(siteRoot, "dist/legal/dpa/index.html"))).toBe(
      true
    );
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

    expect(builtRedirects).toContain("/privacy /legal/privacy-policy 301");
    expect(builtRedirects).toContain("/privacy/ /legal/privacy-policy 301");
    expect(builtRedirects).toContain("/terms /legal/terms-of-service 301");
    expect(builtRedirects).toContain("/terms/ /legal/terms-of-service 301");
    expect(builtRedirects).toContain("/data-deletion /legal/data-deletion 301");
    expect(builtRedirects).toContain(
      "/data-deletion/ /legal/data-deletion 301"
    );
    expect(builtRedirects).toContain("/legal-notice /legal/legal-notice 301");
    expect(builtRedirects).toContain("/legal-notice/ /legal/legal-notice 301");
    expect(builtRedirects).toContain("/dpa /legal/dpa 301");
    expect(builtRedirects).toContain("/dpa/ /legal/dpa 301");
    expect(existsSync(path.join(siteRoot, "dist/dpa/index.html"))).toBe(false);
    expect(existsSync(path.join(siteRoot, "dist/privacy/index.html"))).toBe(
      false
    );
    expect(existsSync(path.join(siteRoot, "dist/terms/index.html"))).toBe(
      false
    );
    expect(
      existsSync(path.join(siteRoot, "dist/data-deletion/index.html"))
    ).toBe(false);
    expect(
      existsSync(path.join(siteRoot, "dist/legal-notice/index.html"))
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

    const pricingHtml = readFileSync(
      path.join(siteRoot, "dist/pricing/index.html"),
      "utf-8"
    );

    expect(normalizeMarkupText(pricingHtml)).toContain(
      "Prices exclude any applicable tax"
    );
    expect(normalizeMarkupText(termsHtml)).toContain(
      "Prices exclude any applicable tax"
    );

    const descriptorsSource = readFileSync(
      path.join(repoRoot, "packages/server/src/http/oauth/descriptors.ts"),
      "utf-8"
    );

    const extractPlatformDefaultScopes = (
      platform: "facebook" | "youtube"
    ): string[] => {
      const match = new RegExp(
        `${platform}:\\s*\\{[\\s\\S]*?defaultScopes:\\s*"(?<scopes>[^"]+)"`,
        "u"
      ).exec(descriptorsSource);

      expect(
        match?.groups?.["scopes"],
        `defaultScopes for ${platform}`
      ).toBeTruthy();

      return (match?.groups?.["scopes"] ?? "")
        .split(/[\s,]+/u)
        .filter((token) => token.length > 0);
    };

    const youtubeDescriptorScopes = extractPlatformDefaultScopes("youtube");
    const facebookDescriptorScopes = extractPlatformDefaultScopes("facebook");

    expect(youtubeDescriptorScopes).toContain(
      "https://www.googleapis.com/auth/youtube.force-ssl"
    );
    expect(facebookDescriptorScopes).not.toContain(
      "pages_read_user_engagement"
    );

    const requiredGoogleUrls = [
      "https://developers.google.com/terms/api-services-user-data-policy",
      ...youtubeDescriptorScopes,
      "https://www.googleapis.com/auth/adwords",
      "https://www.youtube.com/t/terms",
      "https://policies.google.com/privacy",
      "https://myaccount.google.com/permissions",
    ];

    for (const token of requiredGoogleUrls) {
      expect(privacyHtml).toContain(token);
    }

    for (const fbScope of facebookDescriptorScopes) {
      expect(privacyHtml).toContain(fbScope);
    }

    expect(privacyHtml).toContain("Facebook permissions we request");

    // The home page has no Google data notice, so its footer must lead to the policy that does
    expect(builtIndexHtml).toContain('href="/legal/privacy-policy"');
    expect(privacyHtml).toContain('id="google-youtube-api-services"');
    expect(normalizeMarkupText(privacyHtml)).toContain(
      "including the Limited Use requirements"
    );
    expect(privacyHtml).not.toContain("pages_read_user_engagement");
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
      "dist/legal/cookie-policy/index.html",
      "dist/legal/dpa/index.html",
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
      "dist/blog/turn-agents-into-marketers.md",
    ]) {
      const md = readFileSync(path.join(siteRoot, mdPath), "utf-8");

      expect(md).toContain(
        "> Documentation Index: https://peal.social/llms.txt"
      );
    }

    // Search index exposes real API-section entries for the CommandSearch "API" filter
    const searchIndexRaw = readFileSync(
      path.join(siteRoot, "dist/search-index.json"),
      "utf-8"
    );

    const searchIndexJson = decodeSearchIndex(searchIndexRaw);

    const apiSearchItems = searchIndexJson.items.filter(
      (item) => item.section === "api"
    );

    expect(apiSearchItems.length).toBeGreaterThanOrEqual(30);
    expect(apiSearchItems.some((item) => item.href === "/docs/mcp")).toBe(true);
    expect(
      apiSearchItems.some((item) => item.href === "/docs/sdk-and-api")
    ).toBe(true);
    expect(
      apiSearchItems.some((item) => item.title === "Peal_ProposeAdChange_send")
    ).toBe(true);
    expect(
      apiSearchItems.some(
        (item) => item.href === "/docs/api-reference/posts/create"
      )
    ).toBe(true);

    expect(searchIndexRaw).toContain('"POSTGRES_PASSWORD"');
    expect(searchIndexRaw).toContain('"Peal_ProposeAdChange_send"');
    expect(searchIndexRaw).toContain('"/blog/turn-agents-into-marketers"');

    // llms.txt is an index of indexes: every section it names exists and lists Markdown pages
    const sectionIndexes = [
      ...llmsTxt.matchAll(
        /https:\/\/peal\.social(?<file>\/docs\/[a-z-]+\/llms\.txt)\)/gu
      ),
    ].map((match) => match.groups?.["file"] ?? "");

    expect(sectionIndexes.length).toBeGreaterThanOrEqual(6);

    for (const file of sectionIndexes) {
      const index = readFileSync(path.join(siteRoot, "dist", file), "utf-8");

      const linked = [
        ...index.matchAll(
          /\(https:\/\/peal\.social(?<page>\/docs[^)]*\.md)\)/gu
        ),
      ].map((match) => match.groups?.["page"] ?? "");

      expect(linked.length, file).toBeGreaterThan(3);
      expect(
        linked.filter((page) => !existsSync(path.join(siteRoot, "dist", page))),
        file
      ).toStrictEqual([]);
    }

    // The introduction has a Markdown version at /docs.md, like every other page
    expect(
      readFileSync(path.join(siteRoot, "dist/docs.md"), "utf-8")
    ).toContain("https://peal.social/docs/quickstart.md");

    // Agent Markdown preserves SDK imports inside code fences and contains no raw JSX/MDX leaks
    const typescriptMd = readFileSync(
      path.join(siteRoot, "dist/docs/developers/typescript.md"),
      "utf-8"
    );

    expect(typescriptMd).toContain(
      'import { PealClient } from "@peal-social/sdk";'
    );

    const platformsMd = readFileSync(
      path.join(siteRoot, "dist/docs/platforms.md"),
      "utf-8"
    );

    expect(platformsMd).toContain(
      "[LinkedIn](https://peal.social/docs/platforms/linkedin.md)"
    );
    expect(platformsMd).not.toContain("marketingPlatformSpecs.map");
    expect(platformsMd).not.toContain("marketingAdNetworks.map");

    for (const agentMdPath of [
      "dist/llms-full.txt",
      "dist/docs/platforms.md",
      "dist/docs/api-quickstart.md",
      "dist/docs/self-hosting.md",
      "dist/blog/turn-agents-into-marketers.md",
      "dist/blog/human-approved-ads-change-sheets.md",
      "dist/blog/self-hosting-peal-in-two-containers.md",
    ]) {
      const content = readFileSync(path.join(siteRoot, agentMdPath), "utf-8");

      expect(content).not.toContain("<CodeTabs");
      expect(content).not.toContain("<CodeBlock");
      expect(content).not.toContain("<BeforeAfter");
      expect(content).not.toContain("<Callout");
      expect(content).not.toContain("<CtaBand");
      expect(content).not.toContain("<Steps>");
      expect(content).not.toContain("<StepList>");
      expect(content).not.toContain("<CodeGroup>");
      expect(content).not.toContain("<Card");
      expect(content).not.toContain("{/*");
      expect(content).not.toContain("marketingPlatformSpecs.map");
    }

    // Blog Python snippets keep valid 4-space indentation after formatting & build
    const launchBlogMd = readFileSync(
      path.join(siteRoot, "dist/blog/turn-agents-into-marketers.md"),
      "utf-8"
    );

    expect(launchBlogMd).toContain(
      "async def propose_budget_bump() -> None:\n    async_client = AsyncPeal()"
    );

    const adsBlogMd = readFileSync(
      path.join(siteRoot, "dist/blog/human-approved-ads-change-sheets.md"),
      "utf-8"
    );

    expect(adsBlogMd).toContain(
      "client.ads.propose_change_sheet(\n    ad_account_id="
    );
    expect(adsBlogMd).not.toContain("attribution_window");

    // Endpoint pages name the scope they need, and human-only ones say so
    const createPostHtml = readFileSync(
      path.join(siteRoot, "dist/docs/api-reference/posts/create/index.html"),
      "utf-8"
    );

    const approveHtml = readFileSync(
      path.join(
        siteRoot,
        "dist/docs/api-reference/ads/approve-change/index.html"
      ),
      "utf-8"
    );

    expect(createPostHtml).toContain("workspace:write");
    expect(approveHtml).toContain("Needs a person");
    expect(approveHtml).not.toContain("PEAL_API_KEY");

    // Blog, Changelog [slug], RSS, JSON Feed, and Sitemap exist in dist/
    expect(existsSync(path.join(siteRoot, "dist/blog/index.html"))).toBe(true);
    expect(
      existsSync(
        path.join(siteRoot, "dist/blog/turn-agents-into-marketers/index.html")
      )
    ).toBe(true);
    expect(
      existsSync(path.join(siteRoot, "dist/blog/category/ai-mcp/index.html"))
    ).toBe(true);

    const blogRss = readFileSync(
      path.join(siteRoot, "dist/blog/rss.xml"),
      "utf-8"
    );

    expect(blogRss).toContain("<rss");
    expect(blogRss).toContain("turn-agents-into-marketers");

    const changelogFeedJson = readFileSync(
      path.join(siteRoot, "dist/changelog/feed.json"),
      "utf-8"
    );

    expect(changelogFeedJson).toContain("https://jsonfeed.org/version/1.1");

    const sitemapIndex = readFileSync(
      path.join(siteRoot, "dist/sitemap-index.xml"),
      "utf-8"
    );

    expect(sitemapIndex).toContain("sitemap-0.xml");
  });

  it("keeps header listeners alive across bfcache restore without dead ViewTransitions hooks", () => {
    const headerSource = readFileSync(
      path.join(siteRoot, "src/components/site-header.astro"),
      "utf-8"
    );

    const layoutSource = readFileSync(
      path.join(siteRoot, "src/layouts/base-layout.astro"),
      "utf-8"
    );

    for (const source of [headerSource, layoutSource]) {
      expect(source).not.toContain("pagehide");
      expect(source).not.toContain("astro:page-load");
      expect(source).not.toContain("astro:before-swap");
      expect(source).not.toContain("ClientRouter");
    }

    expect(headerSource).toContain('"pageshow"');
  });

  it("classifies MCP and SDK/API search entries under the api scope", () => {
    expect(classifyDocsSearchSection("agents")).toBe("api");
    expect(classifyDocsSearchSection("developers")).toBe("api");
    expect(classifyDocsSearchSection("platforms")).toBe("docs");
    expect(classifyDocsSearchSection("self-hosting")).toBe("docs");

    expect(normalizeSearchSection("api", "/docs/mcp")).toBe("api");
    expect(normalizeSearchSection("docs", "/docs/mcp")).toBe("api");
    expect(normalizeSearchSection("docs", "/docs/sdk-and-api")).toBe("api");
    expect(normalizeSearchSection("docs", "/docs/self-hosting")).toBe("docs");
    expect(normalizeSearchSection("blog", "/blog/post")).toBe("blog");
    expect(normalizeSearchSection("changelog", "/changelog/next")).toBe(
      "changelog"
    );
  });

  it("strips MDX scaffolding outside fences while preserving SDK imports inside code blocks", () => {
    const sample = [
      'import Callout from "../../components/primitives/callout.astro";',
      "",
      "{/* GENERATED COMMENT */}",
      "",
      "# SDK Example",
      "",
      "```ts",
      'import { PealClient } from "@peal-social/sdk";',
      "",
      "const client = new PealClient();",
      "```",
      "",
      '<Callout tone="ai" title="Guardrail">',
      "  Only <code>ProposeAdChange</code> is allowed &mdash; never double-unescape &amp;lt;script&amp;gt;.",
      "</Callout>",
      "",
      "<Steps>",
      "  <li><p><strong>First step.</strong> Check <code>/readyz</code>.</p></li>",
      "</Steps>",
    ].join("\n");

    const cleaned = cleanRawMarkdown(sample);

    expect(cleaned).not.toContain('import Callout from "');
    expect(cleaned).not.toContain("GENERATED COMMENT");
    expect(cleaned).toContain('import { PealClient } from "@peal-social/sdk";');
    expect(cleaned).toContain(
      "> **Guardrail:** Only `ProposeAdChange` is allowed — never double-unescape &lt;script&gt;."
    );
    expect(cleaned).not.toContain("<script>");
    expect(cleaned).toContain("1. **First step.** Check `/readyz`.");
  });

  it("keeps platforms.mdx synchronized with @peal/ui/marketing without raw JSX loops and keeps self-hosting readiness probe accurate", () => {
    const platformsSource = readFileSync(
      path.join(siteRoot, "src/content/docs/platforms.mdx"),
      "utf-8"
    );

    expect(platformsSource).not.toContain("marketingPlatformSpecs.map");
    expect(platformsSource).not.toContain("marketingAdNetworks.map");

    // Limits themselves are generated from `platformRules` and checked by `docs:check`.
    for (const spec of marketingPlatformSpecs) {
      expect(platformsSource).toContain(
        `[${spec.label}](/docs/platforms/${spec.id})`
      );
    }

    for (const network of marketingAdNetworks) {
      expect(platformsSource).toContain(
        `[${network.label}](/docs/platforms/${network.id}-ads)`
      );
    }

    expect(platformsSource).toContain(
      `images up to **${String(pealMediaUploadLimits.imageMb)} MB**`
    );
    expect(platformsSource).toContain(
      `videos up to **${String(pealMediaUploadLimits.videoGb)} GB**`
    );
    expect(platformsSource).toContain(
      `PDFs up to **${String(pealMediaUploadLimits.pdfMb)} MB**`
    );

    const selfHostBlog = readFileSync(
      path.join(
        siteRoot,
        "src/content/blog/self-hosting-peal-in-two-containers.mdx"
      ),
      "utf-8"
    );

    expect(selfHostBlog).toContain("/readyz");
    expect(selfHostBlog).not.toContain("`/healthz` readiness probe");
    expect(selfHostBlog).not.toContain(
      "# Verify readiness\n\ncurl -sf http://127.0.0.1:3001/healthz"
    );
  });

  it("keeps homepage, legal policies, pricing, and platform specs free of invented testimonials, false encryption/backup claims, and unsupported features", () => {
    const indexSource = readFileSync(
      path.join(siteRoot, "src/pages/index.astro"),
      "utf-8"
    );

    for (const forbidden of [
      "Elena Vance",
      "Marcus Reid",
      "Priya Nair",
      "Tomas Lindholm",
      "Northstar Studio",
      "99.4%",
    ]) {
      expect(indexSource).not.toContain(forbidden);
    }

    for (const legalRelPath of [
      "src/pages/legal/legal-notice.astro",
      "src/pages/legal/privacy-policy.astro",
      "src/pages/legal/terms-of-service.astro",
      "src/pages/legal/cookie-policy.astro",
      "src/pages/legal/security.astro",
      "src/pages/legal/data-deletion.astro",
    ]) {
      const normalizedLegalText = normalizeMarkupText(
        readFileSync(path.join(siteRoot, legalRelPath), "utf-8")
      );

      expect(normalizedLegalText, legalRelPath).not.toMatch(
        /workspace-isolated/iu
      );
      expect(normalizedLegalText, legalRelPath).not.toMatch(
        /backups.{0,60}\b90[- ]days?\b/iu
      );
      expect(normalizedLegalText, legalRelPath).not.toMatch(
        /\b90[- ]days?\b.{0,60}backups/iu
      );
    }

    // Encrypted PostgreSQL backups (added in packages/stacks/src/postgres-backup.ts) must match real retention & lock windows.
    const backupStackSource = readRepo(
      "packages/stacks/src/postgres-backup.ts"
    );

    expect(backupStackSource).toContain("BACKUP_RETENTION_DAYS = 5");
    expect(backupStackSource).toContain("BACKUP_LOCK_DAYS = 4");

    for (const backupDocPath of [
      "src/pages/legal/privacy-policy.astro",
      "src/pages/legal/security.astro",
    ]) {
      const normalizedBackupText = normalizeMarkupText(
        readFileSync(path.join(siteRoot, backupDocPath), "utf-8")
      );

      expect(normalizedBackupText, backupDocPath).toContain("5 days");
      expect(normalizedBackupText, backupDocPath).toContain("4-day immutable");
    }

    const normalizedTermsText = normalizeMarkupText(
      readFileSync(
        path.join(siteRoot, "src/pages/legal/terms-of-service.astro"),
        "utf-8"
      )
    );

    const normalizedPricingSource = readFileSync(
      path.join(siteRoot, "src/pages/pricing.astro"),
      "utf-8"
    ).replaceAll(/\s+/gu, " ");

    expect(normalizedTermsText).not.toMatch(/USD caps/iu);
    expect(normalizedTermsText).toContain("Prices exclude any applicable tax");
    expect(normalizedPricingSource).toContain(
      "Prices exclude any applicable tax"
    );

    const descriptorsSource = readFileSync(
      path.join(repoRoot, "packages/server/src/http/oauth/descriptors.ts"),
      "utf-8"
    );

    const privacySource = readFileSync(
      path.join(siteRoot, "src/pages/legal/privacy-policy.astro"),
      "utf-8"
    );

    const youtubeSource = readFileSync(
      path.join(siteRoot, "src/content/docs/platforms/youtube.mdx"),
      "utf-8"
    );

    for (const scope of [
      "https://www.googleapis.com/auth/youtube.upload",
      "https://www.googleapis.com/auth/youtube.readonly",
      "https://www.googleapis.com/auth/youtube.force-ssl",
    ]) {
      expect(descriptorsSource).toContain(scope);
      expect(privacySource).toContain(scope);
    }

    for (const fbScope of [
      "pages_show_list",
      "pages_read_engagement",
      "pages_manage_posts",
      "pages_manage_engagement",
      "read_insights",
    ]) {
      expect(descriptorsSource).toContain(fbScope);
      expect(privacySource).toContain(fbScope);
    }

    expect(descriptorsSource).not.toContain("pages_read_user_engagement");
    expect(privacySource).not.toContain("pages_read_user_engagement");
    expect(privacySource).not.toContain("pages_read_user_content");
    expect(privacySource).toContain("Facebook permissions we request");
    expect(youtubeSource).toContain("youtube.force-ssl");

    for (const sourceText of [
      normalizeMarkupText(privacySource),
      normalizedTermsText,
      youtubeSource,
    ]) {
      expect(sourceText).not.toContain(
        "automated YouTube comment workflows are disabled"
      );
      expect(sourceText).not.toContain(
        "Unattended YouTube comment automations"
      );
      expect(sourceText).toContain(
        "Peal does not reply to, moderate or automatically generate YouTube comments"
      );
    }

    for (const spec of marketingPlatformSpecs) {
      expect(spec.notes, spec.id).not.toContain("pinned");

      if (spec.id === "x" || spec.id === "threads") {
        expect(spec.notes, spec.id).not.toContain("polls");
      }
    }
  });

  it("claims masked recordings only while the app masks them", () => {
    const client = readRepo("packages/app/src/telemetry/PostHogClient.ts");

    expect(client).toContain('maskTextSelector: "*"');
    expect(client).toContain("maskAllInputs: true");
    expect(client).toContain('blockSelector: "img, video, audio, canvas"');

    for (const relPath of [
      "packages/site/src/pages/legal/cookie-policy.astro",
      "packages/site/src/pages/legal/privacy-policy.astro",
    ]) {
      const text = normalizeMarkupText(readRepo(relPath));

      expect(text, relPath).toMatch(
        /all (?:on-screen )?text\b.{0,80}\bmasked\b.{0,80}\bimages and videos are left out/u
      );
      expect(text, relPath).not.toMatch(
        /other (?:on-screen )?text.{0,40}(?:is not|stays visible)/u
      );
    }
  });

  it("documents every app, server, and site browser storage and cookie key in cookie-policy.astro", () => {
    const cookiePolicySource = readFileSync(
      path.join(siteRoot, "src/pages/legal/cookie-policy.astro"),
      "utf-8"
    );

    const appPersistenceSource = readFileSync(
      path.join(repoRoot, "packages/app/src/persistence/AppPersistence.ts"),
      "utf-8"
    );

    const appPersistenceKeys = extractRegexKeys(
      appPersistenceSource,
      /\bconst\s+[A-Z0-9_]+_(?:STORAGE_KEY|COOKIE_NAME)\s*=\s*"(?<key>[^"]+)"/gu
    );

    expect(appPersistenceKeys.length).toBeGreaterThanOrEqual(6);

    const backendClientSource = readFileSync(
      path.join(repoRoot, "packages/app/src/api/PealBackendClient.ts"),
      "utf-8"
    );

    const backendClientKeys = extractRegexKeys(
      backendClientSource,
      /\bconst\s+[A-Z0-9_]+_(?:SESSION_KEY|STORAGE_KEY|COOKIE_NAME)\s*=\s*"(?<key>[^"]+)"/gu
    );

    expect(backendClientKeys.length).toBeGreaterThanOrEqual(1);

    const oauthConnectSource = readFileSync(
      path.join(repoRoot, "packages/server/src/http/OAuthConnectRoutes.ts"),
      "utf-8"
    );

    const oauthCookieKeys = extractRegexKeys(
      oauthConnectSource,
      /\bconst\s+[A-Z0-9_]+_COOKIE_NAME\s*=\s*"(?<key>[^"]+)"/gu
    );

    expect(oauthCookieKeys.length).toBeGreaterThanOrEqual(1);

    const confirmationCookieKeys = extractRegexKeys(
      readFileSync(
        path.join(repoRoot, "packages/server/src/auth/EmailConfirmation.ts"),
        "utf-8"
      ),
      /\bconst\s+[A-Z0-9_]+_COOKIE_NAME\s*=\s*"(?<key>[^"]+)"/gu
    );

    expect(confirmationCookieKeys.length).toBeGreaterThanOrEqual(2);

    const themeToggleKeys = extractRegexKeys(
      readFileSync(
        path.join(siteRoot, "src/components/primitives/theme-toggle.astro"),
        "utf-8"
      ),
      /\bconst\s+[A-Z0-9_]*STORAGE_KEY\s*=\s*"(?<key>[^"]+)"/gu
    );

    const baseLayoutKeys = extractRegexKeys(
      readFileSync(
        path.join(siteRoot, "src/layouts/base-layout.astro"),
        "utf-8"
      ),
      /localStorage\.getItem\("(?<key>[^"]+)"\)/gu
    );

    const siteAnalyticsKeys = extractRegexKeys(
      readRepo("packages/site/src/lib/site-analytics.ts"),
      /\bconst\s+[A-Z0-9_]+_STORAGE_KEY\s*=\s*"(?<key>[^"]+)"/gu
    );

    const siteTabKeys = collectSyncKeys(path.join(siteRoot, "src"));

    expect(themeToggleKeys.length).toBeGreaterThanOrEqual(1);
    expect(baseLayoutKeys.length).toBeGreaterThanOrEqual(1);
    expect(siteTabKeys.length).toBeGreaterThanOrEqual(1);
    expect(siteAnalyticsKeys.length).toBeGreaterThanOrEqual(1);

    const allDiscoveredKeys = [
      ...new Set([
        ...appPersistenceKeys,
        ...backendClientKeys,
        ...oauthCookieKeys,
        ...confirmationCookieKeys.map((key) => `__Secure-better-auth.${key}`),
        ...themeToggleKeys,
        ...baseLayoutKeys,
        ...siteTabKeys,
        ...siteAnalyticsKeys,
      ]),
    ];

    const undocumented = allDiscoveredKeys.filter(
      (key) => !cookiePolicySource.includes(`<code>${key}</code>`)
    );

    expect(undocumented).toStrictEqual([]);
    expect(cookiePolicySource).toContain(
      "<code>__Secure-better-auth.relay_state</code>"
    );
    expect(cookiePolicySource).toContain(
      "<code>peal:&lt;user&gt;:&lt;workspace&gt;:*</code>"
    );
    expect(cookiePolicySource).toContain(
      "<code>peal:&lt;user&gt;:&lt;workspace&gt;:meta</code>"
    );
    expect(cookiePolicySource).toContain(
      "<code>ph_&lt;project key&gt;_posthog</code>"
    );
    expect(cookiePolicySource).toContain(
      "<code>ph_&lt;project key&gt;_session_registered_properties</code>"
    );
    expect(cookiePolicySource).toContain(
      "<code>__ph_opt_in_out_&lt;project key&gt;</code>"
    );
    expect(cookiePolicySource).not.toContain(
      "better-auth.last_used_login_method"
    );
    expect(cookiePolicySource).not.toContain("peal:last-login-method");

    const auditedBrowserStorageFiles = new Set([
      path.join(repoRoot, "packages/app/src/persistence/AppPersistence.ts"),
      path.join(repoRoot, "packages/app/src/api/PealBackendClient.ts"),
      path.join(siteRoot, "src/components/primitives/code-tabs.astro"),
      path.join(siteRoot, "src/components/primitives/theme-toggle.astro"),
      path.join(siteRoot, "src/layouts/base-layout.astro"),
      path.join(siteRoot, "src/lib/site-analytics.ts"),
    ]);

    const unexpectedStorageFiles = [
      ...collectUnexpectedStorageFiles(
        path.join(repoRoot, "packages/app/src"),
        auditedBrowserStorageFiles
      ),
      ...collectUnexpectedStorageFiles(
        path.join(siteRoot, "src"),
        auditedBrowserStorageFiles
      ),
    ];

    expect(unexpectedStorageFiles).toStrictEqual([]);
  });

  it("keeps self-hosting platform-apps.mdx permissions table synchronized with SOCIAL_OAUTH_DESCRIPTORS", () => {
    const descriptorsSource = readFileSync(
      path.join(repoRoot, "packages/server/src/http/oauth/descriptors.ts"),
      "utf-8"
    );

    const platformAppsSource = readFileSync(
      path.join(siteRoot, "src/content/docs/self-hosting/platform-apps.mdx"),
      "utf-8"
    );

    const extractConstString = (name: string): string => {
      const match = new RegExp(
        `export const ${name}\\s*=\\s*"(?<value>[^"]+)"`,
        "u"
      ).exec(descriptorsSource);

      expect(match?.groups?.["value"], `constant ${name}`).toBeTruthy();

      return match?.groups?.["value"] ?? "";
    };

    const linkedinProfileScopes = extractConstString("LINKEDIN_PROFILE_SCOPES");
    const linkedinPageScopes = extractConstString("LINKEDIN_PAGE_SCOPES");

    const socialBlockMatch =
      /export const SOCIAL_OAUTH_DESCRIPTORS[\s\S]*?=\s*\{(?<body>[\s\S]*?)\n\};/u.exec(
        descriptorsSource
      );

    expect(socialBlockMatch?.groups?.["body"]).toBeTruthy();
    const socialBlock = socialBlockMatch?.groups?.["body"] ?? "";

    const extractDescriptorScopes = (platform: string): string[] => {
      const entryMatch = new RegExp(
        `\\b${platform}:\\s*\\{[\\s\\S]*?defaultScopes:\\s*(?:"(?<literal>[^"]+)"|(?<ident>[A-Z0-9_]+))`,
        "u"
      ).exec(socialBlock);

      expect(entryMatch, `SOCIAL_OAUTH_DESCRIPTORS.${platform}`).not.toBeNull();
      const literal = entryMatch?.groups?.["literal"];
      const ident = entryMatch?.groups?.["ident"];
      let raw = literal ?? "";

      if (ident === "LINKEDIN_PROFILE_SCOPES") {
        raw = linkedinProfileScopes;
      }

      expect(raw, `resolved scopes for ${platform}`).toBeTruthy();

      return splitDescriptorScopes(raw);
    };

    const expectedByRow = new Map<string, string[]>([
      ["LinkedIn", extractDescriptorScopes("linkedin")],
      ["LinkedIn pages", splitDescriptorScopes(linkedinPageScopes)],
      ["X", extractDescriptorScopes("x")],
      ["Instagram", extractDescriptorScopes("instagram")],
      ["Facebook", extractDescriptorScopes("facebook")],
      [
        "Threads",
        [...extractDescriptorScopes("threads"), "threads_location_tagging"],
      ],
      ["TikTok", extractDescriptorScopes("tiktok")],
      ["YouTube", extractDescriptorScopes("youtube")],
    ]);

    const sectionMatch =
      /## Permissions to request\s*\n(?<table>[\s\S]*?)(?:\n## |\n*$)/u.exec(
        platformAppsSource
      );

    expect(sectionMatch?.groups?.["table"]).toBeTruthy();

    const tableLines = (sectionMatch?.groups?.["table"] ?? "")
      .split("\n")
      .flatMap((line) => {
        const trimmed = line.trim();

        return trimmed.startsWith("|") ? [trimmed] : [];
      });

    // Skip header and separator rows
    const dataRows = tableLines.slice(2);
    const seenRows = new Set<string>();

    for (const row of dataRows) {
      const cells = row
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim());

      expect(cells.length, row).toBe(2);
      const network = cells[0] ?? "";
      const permissionsCell = cells[1] ?? "";
      seenRows.add(network);

      const expectedScopes = expectedByRow.get(network);

      expect(
        expectedScopes,
        `unexpected network row "${network}" in platform-apps.mdx`
      ).toBeDefined();

      const documentedScopes = [
        ...permissionsCell.matchAll(/`(?<token>[^`]+)`/gu),
      ].flatMap((match) => {
        const token = match.groups?.["token"] ?? "";

        return token.length > 0 && !token.includes("=") ? [token] : [];
      });

      expect(documentedScopes, `permissions row for ${network}`).toStrictEqual(
        expectedScopes ?? []
      );

      if (network === "YouTube") {
        expect(permissionsCell).toContain("YOUTUBE_FIRST_COMMENT_ENABLED=true");
      }

      if (network === "Threads") {
        expect(permissionsCell).toContain(
          "THREADS_LOCATION_TAGGING_ENABLED=true"
        );
      }
    }

    expect([...seenRows].toSorted()).toStrictEqual(
      [...expectedByRow.keys()].toSorted()
    );
  });

  it("asks again about analytics after 180 days, and reads anything else as no answer", () => {
    const day = 24 * 60 * 60 * 1000;
    const now = 1_800_000_000_000;

    for (const choice of ["accepted", "declined"] as const) {
      const stored = encodeAnalyticsChoice(choice, now);

      expect(decodeAnalyticsChoice(stored, now)).toBe(choice);
      expect(
        decodeAnalyticsChoice(stored, now + ANALYTICS_CHOICE_DAYS * day - 1)
      ).toBe(choice);
      expect(
        decodeAnalyticsChoice(stored, now + ANALYTICS_CHOICE_DAYS * day)
      ).toBeNull();
      expect(decodeAnalyticsChoice(stored, now - 1)).toBeNull();
    }

    for (const raw of [
      null,
      "",
      "accepted",
      "accepted:",
      "accepted:soon",
      `yes:${String(now)}`,
    ]) {
      expect(decodeAnalyticsChoice(raw, now), String(raw)).toBeNull();
    }
  });

  it("measures visits on peal.social only", () => {
    expect(canMeasure("peal.social")).toBe(true);

    for (const host of [
      "localhost",
      "staging.peal.social",
      "pr-1.peal.social",
      "peal.example.com",
    ]) {
      expect(canMeasure(host), host).toBe(false);
    }
  });

  it("shows a waiting reply on the chat button only while the chat is closed", () => {
    const reply = { count: 1, kind: "unread" } as const;

    expect(chatButtonAfter(reply, false)).toStrictEqual({
      isBusy: false,
      isOpen: false,
      label: "Chat with us: you have a reply",
      showsReply: true,
    });
    expect(chatButtonAfter(reply, true)).toMatchObject({
      isOpen: true,
      showsReply: false,
    });
    expect(
      chatButtonAfter({ count: 0, kind: "unread" }, false).showsReply
    ).toBe(false);
    expect(chatButtonAfter({ kind: "loading" }, false)).toMatchObject({
      isBusy: true,
      isOpen: false,
    });
    expect(chatButtonAfter({ kind: "opened" }, false).isOpen).toBe(true);

    for (const kind of ["closed", "failed"] as const) {
      expect(chatButtonAfter({ kind }, true).isOpen, kind).toBe(false);
    }
  });

  it("loads the support chat by itself only when its cookie names a conversation", () => {
    const cookie =
      "crisp-client%2Fsession%2F4d7aa8f1-6f97-4c6a-bcd8-79850beab6dc";

    expect(hasConversation("")).toBe(false);
    expect(hasConversation("other=1")).toBe(false);
    expect(hasConversation(`${cookie}=`)).toBe(false);
    expect(hasConversation("crisp-client%2Fsession%2Fanother=session_1")).toBe(
      false
    );
    expect(hasConversation(`other=1; ${cookie}=session_1`)).toBe(true);
  });

  it("states the real lifetimes of analytics and chat in the policies", () => {
    const cookiePolicy = normalizeMarkupText(
      readRepo("packages/site/src/pages/legal/cookie-policy.astro")
    );

    const analytics = readRepo("packages/site/src/lib/site-analytics.ts");
    const appPostHog = readRepo("packages/app/src/telemetry/PostHogClient.ts");
    const supportChat = readRepo("packages/site/src/lib/support-chat.ts");

    expect(cookiePolicy).toContain(
      `We ask again after ${String(ANALYTICS_CHOICE_DAYS)} days`
    );
    expect(cookiePolicy).toContain(`Cookie: ${String(CHAT_COOKIE_DAYS)} days`);
    expect(cookiePolicy).toContain("advertising features are turned off");
    expect(cookiePolicy).toContain("The website never records your screen");
    expect(cookiePolicy).toContain("local storage on app.peal.social");
    expect(cookiePolicy).not.toContain("Cookie: 365 days");

    // What those sentences promise.
    expect(analytics).toContain("allow_google_signals: false");
    expect(analytics).toContain("allow_ad_personalization_signals: false");
    expect(analytics).toContain('ad_storage: "denied"');
    // Google's tag drops the cookie options from `config`, so they have to be in `set`, before it.
    expect(analytics).toMatch(
      /gtag\?\.\("set", \{[^}]*cookie_domain: "none",\s*cookie_expires: CHOICE_SECONDS,[^}]*\}\);\s*window\.gtag\?\.\("js", new Date\(\)\);\s*window\.gtag\?\.\("config", id\);/u
    );
    expect(GA4_MEASUREMENT_ID).toMatch(/^G-[A-Z0-9]{10}$/u);
    expect(analytics).toContain("disable_session_recording: true");
    expect(analytics).toContain('persistence: "localStorage"');
    expect(analytics).not.toContain("identify(");
    expect(appPostHog).toContain('persistence: "localStorage"');
    expect(appPostHog).toContain("cross_subdomain_cookie: false");
    expect(supportChat).toContain(
      "window.CRISP_COOKIE_DOMAIN = window.location.hostname"
    );
  });

  it("starts analytics and the support chat from one place each, never from a page's own markup", () => {
    const walkSourceFiles = (dir: string): string[] => {
      const files: string[] = [];

      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);

        if (entry.isDirectory()) {
          files.push(...walkSourceFiles(fullPath));
        } else if (/\.(?:ts|tsx|js|mjs|astro|mdx|md)$/u.test(entry.name)) {
          files.push(fullPath);
        }
      }

      return files;
    };

    const siteSource = path.join(siteRoot, "src");

    const filesMatching = (
      dirs: readonly string[],
      pattern: RegExp
    ): string[] =>
      dirs
        .flatMap(walkSourceFiles)
        .flatMap((filePath) =>
          pattern.test(readFileSync(filePath, "utf-8"))
            ? [path.relative(repoRoot, filePath)]
            : []
        )
        .toSorted();

    expect(
      filesMatching(
        [path.join(repoRoot, "packages/app/src"), siteSource],
        /(?:(?:from|import)\s+["']posthog-js(?:\/[^"']*)?["']|import\(\s*["']posthog-js(?:\/[^"']*)?["']\s*\))/u
      )
    ).toStrictEqual([
      "packages/app/src/telemetry/PostHogClient.ts",
      "packages/site/src/lib/site-analytics.ts",
    ]);

    expect(filesMatching([siteSource], /googletagmanager\.com/u)).toStrictEqual(
      ["packages/site/src/lib/site-analytics.ts"]
    );

    expect(filesMatching([siteSource], /client\.crisp\.chat/u)).toStrictEqual([
      "packages/site/src/lib/support-chat.ts",
    ]);

    // Only the notice starts analytics, after it has read or heard an answer.
    expect(filesMatching([siteSource], /\bstartAnalytics\(/u)).toStrictEqual([
      "packages/site/src/components/analytics-notice.astro",
    ]);

    expect(
      filesMatching(
        [siteSource],
        /<(?:script|iframe)\b[^>]*\bsrc\s*=\s*["'](?:https?:)?\/\//iu
      )
    ).toStrictEqual([]);
  });

  it("discloses Free workspace limits, tax exclusion alongside prices, YouTube approval status, and never calls Peal Cloud Free forever", () => {
    const freeCard = marketingPricingCards.find((card) => card.tier === "free");

    expect(freeCard?.highlights).toContain("1 Free workspace per person");
    expect(freeCard?.description).toContain("1 Free workspace per person");
    expect(freeCard?.billingCadenceLabel).toBe("per month");

    const accountsRow = planComparisonRows.find(
      (row) => row.feature === "Connected social accounts"
    );

    expect(accountsRow?.values[0]).toContain("1 Free workspace per person");

    const youtubeSpec = marketingPlatformSpecs.find(
      (spec) => spec.id === "youtube"
    );

    expect(youtubeSpec?.notes).toContain("pending Google approval");
    expect(youtubeSpec?.followUps).toContain("pending Google approval");

    const platformsDoc = readRepo(
      "packages/site/src/content/docs/platforms.mdx"
    );

    expect(platformsDoc).toContain(
      "First comment (pending Google approval on Peal Cloud)"
    );

    const homeClosingSource = readRepo(
      "packages/site/src/components/blocks/home-closing.astro"
    );

    expect(homeClosingSource).toContain("+ applicable tax");

    const marketingDataSource = readRepo(
      "packages/site/src/lib/marketing-data.ts"
    );

    expect(marketingDataSource).toContain("+ applicable tax");
    expect(marketingDataSource).toContain("excl. tax");

    if (existsSync(path.join(siteRoot, "dist/pricing/index.html"))) {
      const pricingHtml = readFileSync(
        path.join(siteRoot, "dist/pricing/index.html"),
        "utf-8"
      );

      const freeCardMatch =
        /<div\b[^>]*data-pricing-card="free"[\s\S]*?<\/div>\s*<\/div>\s*<div\b[^>]*data-pricing-card="pro"/u.exec(
          pricingHtml
        );

      expect(freeCardMatch).not.toBeNull();
      const freeCardText = normalizeMarkupText(freeCardMatch?.[0] ?? "");

      expect(freeCardText).toContain("$0 a month");
      expect(freeCardText).not.toContain("forever");
      expect(freeCardText).toContain("1 Free workspace per person");

      const pricingText = normalizeMarkupText(pricingHtml);

      expect(pricingText).toContain("$29 a month excl. tax");
      expect(pricingText).toContain("$49 a month excl. tax");
      expect(pricingText).toContain("$99 a month excl. tax");
      expect(pricingText).toContain("Self-host for free");
    }
  });

  it("keeps formal verification counts, well-known trust/agent discovery assets, commercial license CTA, and MCP count aligned with source", () => {
    const z3Files = readdirSync(
      path.join(repoRoot, "packages/domain/prove")
    ).filter((file) => file.endsWith(".prove.test.ts"));

    const tlaFiles = readdirSync(
      path.join(repoRoot, "packages/server/tla")
    ).filter((file) => file.endsWith(".tla.ts"));

    const tearFiles = readdirSync(
      path.join(repoRoot, "packages/server/test")
    ).filter((file) => file.endsWith(".tear.ts"));

    expect(z3Files).toHaveLength(z3ProofSuiteCount);
    expect(tlaFiles).toHaveLength(tlaSpecCount);
    expect(tearFiles).toHaveLength(tearModelCount);

    const securityTxt = readRepo(
      "packages/site/public/.well-known/security.txt"
    );

    expect(securityTxt).toContain("Contact: mailto:security@peal.social");
    expect(securityTxt).toContain("Policy: https://peal.social/legal/security");
    expect(securityTxt).toContain(
      "Canonical: https://peal.social/.well-known/security.txt"
    );
    expect(securityTxt).toContain("Preferred-Languages:");

    const expiresMatch = /^Expires:\s*(?<iso>.+)$/mu.exec(securityTxt);

    expect(expiresMatch?.groups?.["iso"]).toBeTruthy();
    expect(Number.isNaN(Date.parse(expiresMatch?.groups?.["iso"] ?? ""))).toBe(
      false
    );

    const AgentSkillsIndexSchema = Schema.Struct({
      skills: Schema.Array(
        Schema.Struct({
          digest: Schema.String,
          license: Schema.String,
          mcpEndpoint: Schema.String,
          name: Schema.String,
          openApiUrl: Schema.String,
          references: Schema.Array(
            Schema.Struct({
              digest: Schema.String,
              name: Schema.String,
              url: Schema.String,
            })
          ),
          repository: Schema.String,
          url: Schema.String,
        })
      ),
    });

    const agentSkillsRaw = readRepo(
      "packages/site/public/.well-known/agent-skills/index.json"
    );

    const agentSkills = Schema.decodeUnknownSync(
      Schema.fromJsonString(AgentSkillsIndexSchema)
    )(agentSkillsRaw);

    expect(agentSkills.skills).toHaveLength(1);
    const [pealSkill] = agentSkills.skills;

    expect(pealSkill).toBeDefined();

    if (pealSkill !== undefined) {
      const sha256Of = (relPath: string): string =>
        `sha256:${createHash("sha256").update(readRepo(relPath)).digest("hex")}`;

      expect(pealSkill.name).toBe("peal");
      expect(pealSkill.license).toBe("Apache-2.0");
      expect(pealSkill.mcpEndpoint).toBe("https://api.peal.social/api/mcp");
      expect(pealSkill.openApiUrl).toBe("https://api.peal.social/openapi.json");
      expect(pealSkill.url).toBe("https://peal.social/SKILL.md");
      expect(pealSkill.digest).toBe(
        sha256Of("packages/skills/skills/peal/SKILL.md")
      );

      for (const reference of pealSkill.references) {
        expect(reference.digest).toBe(
          sha256Of(
            `packages/skills/skills/peal/references/${reference.name}.md`
          )
        );
      }
    }

    const commercialMailto =
      "mailto:hello@peal.social?subject=Commercial%20License";

    expect(readRepo("packages/site/src/pages/legal/security.astro")).toContain(
      commercialMailto
    );
    expect(
      readRepo("packages/site/src/components/header/navigation.ts")
    ).toContain("https://app.peal.social/demo");

    for (const relPath of [
      "PRODUCT.md",
      ".github/DEVELOPMENT.md",
      "packages/server/package.json",
      "packages/skills/.claude-plugin/plugin.json",
      "packages/skills/.cursor-plugin/plugin.json",
    ]) {
      const content = readRepo(relPath);

      expect(content, relPath).not.toMatch(/17[- ]tool|17 curated|17 MCP/u);
    }

    if (existsSync(path.join(siteRoot, "dist/index.html"))) {
      expect(
        existsSync(path.join(siteRoot, "dist/.well-known/security.txt"))
      ).toBe(true);
      expect(
        existsSync(
          path.join(siteRoot, "dist/.well-known/agent-skills/index.json")
        )
      ).toBe(true);
    }
  });
});
