import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import {
  accountsMonthly,
  freeAccountsOf,
  pricingExamples,
  rateCard,
} from "peal-contract/rate-card";
import { indexable } from "peal-ui/lib/site/links";
import {
  hasProhibitedBrandToken,
  robotsTxtIssues,
} from "peal-ui/lib/site/seo-hygiene";
import { describe, expect, it } from "vitest";

import {
  llmsTxt,
  pricingMarkdown,
  sitemapXml,
  siteSitemapRoutes,
} from "../src/machine-readable.ts";

const packageRoot = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(packageRoot, "../..");

const skippedDirs = new Set([".astro", "dist", "node_modules", "out"]);

const scannedExt = new Set([
  ".astro",
  ".html",
  ".json",
  ".md",
  ".mdx",
  ".ts",
  ".txt",
]);

const scanDirectory = (dir: string, acc: string[]): void => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!skippedDirs.has(entry.name)) {
        scanDirectory(path.join(dir, entry.name), acc);
      }

      continue;
    }

    if (scannedExt.has(path.extname(entry.name).toLowerCase())) {
      acc.push(path.join(dir, entry.name));
    }
  }
};

const extractVisibleText = (html: string): string => {
  const lower = html.toLowerCase();
  let output = "";
  let index = 0;

  while (index < html.length) {
    if (lower.startsWith("<script", index)) {
      const end = lower.indexOf("</script", index);

      if (end === -1) {
        break;
      }

      const close = html.indexOf(">", end);

      index = close === -1 ? html.length : close + 1;
      output += " ";
      continue;
    }

    if (lower.startsWith("<style", index)) {
      const end = lower.indexOf("</style", index);

      if (end === -1) {
        break;
      }

      const close = html.indexOf(">", end);

      index = close === -1 ? html.length : close + 1;
      output += " ";
      continue;
    }

    if (html[index] === "<") {
      const close = html.indexOf(">", index);

      index = close === -1 ? html.length : close + 1;
      output += " ";
      continue;
    }

    output += html[index] ?? "";
    index += 1;
  }

  return output.replaceAll(/\s+/gu, " ").trim();
};

describe("peal-site CI SEO and AEO guardrails", () => {
  it("keeps peal.social indexable and robots.txt open to search and AI bots", () => {
    const robots = readFileSync(
      path.join(packageRoot, "public/robots.txt"),
      "utf-8"
    );

    expect(indexable).toBe(true);
    expect(
      robotsTxtIssues(robots, [
        "https://peal.social/sitemap.xml",
        "https://peal.social/blog/sitemap.xml",
        "https://docs.peal.social/sitemap.xml",
      ])
    ).toEqual([]);
  });

  it("keeps /llms.txt and /pricing.md aligned with pricing.ts and rateCard", () => {
    const llms = llmsTxt("https://peal.social");
    const pricingMd = pricingMarkdown("https://peal.social");
    const freeCount = freeAccountsOf(rateCard);

    expect(llms).toContain(`First ${String(freeCount)} connected accounts`);
    expect(llms).toContain("https://peal.social/pricing.md");
    expect(pricingMd).toContain(
      `First ${String(freeCount)} connected accounts`
    );

    const expectedTotals = pricingExamples.fullMonths.map((accounts) => {
      const cents = accountsMonthly(accounts);

      return cents === 0 ? "$0" : `$${(cents / 100).toLocaleString("en-US")}`;
    });

    expect(expectedTotals.every((total) => pricingMd.includes(total))).toBe(
      true
    );
  });

  it("enforces canonical, JSON-LD, and readable SSR copy in base layout and built HTML", () => {
    const baseAstro = readFileSync(
      path.join(packageRoot, "src/layouts/base.astro"),
      "utf-8"
    );

    expect(baseAstro).toContain('rel="canonical"');
    expect(baseAstro).toContain('<slot name="head" />');

    const keyPages = [
      "dist/index.html",
      "dist/pricing/index.html",
      "dist/agents/index.html",
      "dist/social-media-api/index.html",
      "dist/platforms/instagram/index.html",
      "dist/platform-specs/index.html",
    ];

    const missingChecks: string[] = [];

    for (const relPath of keyPages) {
      const fullPath = path.join(packageRoot, relPath);

      if (!existsSync(fullPath)) {
        continue;
      }

      const html = readFileSync(fullPath, "utf-8");
      const plainText = extractVisibleText(html);

      if (!html.includes('rel="canonical"')) {
        missingChecks.push(`${relPath}: missing canonical`);
      }

      if (!html.includes("application/ld+json")) {
        missingChecks.push(`${relPath}: missing JSON-LD`);
      }

      if (html.includes("noindex")) {
        missingChecks.push(`${relPath}: unexpected noindex`);
      }

      if (plainText.length < 500) {
        missingChecks.push(
          `${relPath}: thin SSR text (${String(plainText.length)})`
        );
      }
    }

    expect(missingChecks).toEqual([]);
  });

  it("wires lastmod into dated sitemap entries", () => {
    const xml = sitemapXml(
      "https://peal.social",
      siteSitemapRoutes("2026-12-06")
    );

    const urlCount = xml.match(/<url>/gu)?.length ?? 0;

    const lastmodCount =
      xml.match(/<lastmod>2026-12-06<\/lastmod>/gu)?.length ?? 0;

    expect(urlCount).toBeGreaterThan(20);
    expect(lastmodCount).toBeGreaterThanOrEqual(20);
  });

  it("contains zero prohibited third-party product strings in tracked site and README files", () => {
    const files: string[] = [];

    scanDirectory(packageRoot, files);

    const extraReadmes = [
      path.join(repoRoot, "README.md"),
      path.join(repoRoot, "packages/peal-sdk/README.md"),
      path.join(repoRoot, "packages/peal-cli/README.md"),
      path.join(repoRoot, "packages/peal-mcp/README.md"),
      path.join(repoRoot, "packages/peal-n8n/README.md"),
      path.join(repoRoot, "packages/peal-skills/README.md"),
    ];

    for (const filePath of extraReadmes) {
      if (existsSync(filePath) && statSync(filePath).isFile()) {
        files.push(filePath);
      }
    }

    const hits = files.filter((filePath) =>
      hasProhibitedBrandToken(readFileSync(filePath, "utf-8"))
    );

    expect(hits).toEqual([]);
  });
});
