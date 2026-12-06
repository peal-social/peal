import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { hasProhibitedBrandToken } from "peal-ui/lib/site/seo-hygiene";
import { describe, expect, it } from "vitest";

import { editorialAnatomyIssues } from "../src/editorial.ts";
import { editorialGuides } from "../src/guides.ts";
import { blogLlmsTxt, blogSitemapXml } from "../src/seo.ts";

const packageRoot = path.resolve(import.meta.dirname, "..");

const skippedDirs = new Set([".astro", "dist", "node_modules"]);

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

describe("peal-blog CI SEO and AEO guardrails", () => {
  it("emits canonical, JSON-LD, RSS, and llms.txt discovery links in base layout", () => {
    const baseAstro = readFileSync(
      path.join(packageRoot, "src/layouts/base.astro"),
      "utf-8"
    );

    expect(baseAstro).toContain('rel="canonical"');
    expect(baseAstro).toContain("application/ld+json");
    expect(baseAstro).toContain('rel="describedby"');
    expect(baseAstro).toContain('type="application/rss+xml"');
    expect(baseAstro).toContain('type="text/markdown"');
  });

  it("requires lastmod on every blog sitemap entry and valid guide anatomy", () => {
    const guides = [...editorialGuides("en"), ...editorialGuides("fr")];

    const xml = blogSitemapXml({
      base: "/blog",
      guides,
      posts: [
        {
          excerpt: "Synthetic post",
          locale: "en",
          publishedAt: new Date("2026-12-01T00:00:00Z"),
          slug: "synthetic-post",
          title: "Synthetic Post",
          updatedAt: new Date("2026-12-05T00:00:00Z"),
        },
      ],
      site: "https://peal.social",
    });

    const urlCount = xml.match(/<url>/gu)?.length ?? 0;

    const lastmodCount =
      xml.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/gu)?.length ?? 0;

    expect(lastmodCount).toBe(urlCount);
    expect(guides.flatMap((guide) => editorialAnatomyIssues(guide))).toEqual(
      []
    );
  });

  it("exposes /blog/llms.txt with Markdown guide links", () => {
    const guides = [...editorialGuides("en"), ...editorialGuides("fr")];

    const llms = blogLlmsTxt({
      base: "/blog",
      guides,
      posts: [],
      site: "https://peal.social",
    });

    expect(llms).toContain("https://peal.social/llms.txt");
    expect(llms).toContain(".md)");
  });

  it("contains zero prohibited third-party product strings in tracked blog files", () => {
    const files: string[] = [];

    scanDirectory(packageRoot, files);

    const hits = files.filter((filePath) =>
      hasProhibitedBrandToken(readFileSync(filePath, "utf-8"))
    );

    expect(hits).toEqual([]);
  });
});
