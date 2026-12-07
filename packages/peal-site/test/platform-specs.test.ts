import { PlatformSchema } from "peal-contract/platform";
import { describe, expect, it } from "vitest";

import { llmsTxt, siteSitemapRoutes } from "../src/machine-readable.ts";
import {
  buildPlatformLimitRows,
  platformSpecsMarkdown,
  platformSpecsPage,
} from "../src/platform-specs.ts";

describe("2026 Platform Specs & API Limits flagship reference", () => {
  it("covers every publishing platform from PlatformSchema with live rules", () => {
    const rows = buildPlatformLimitRows("en");

    expect(rows.length).toBe(PlatformSchema.literals.length);
    expect(rows.every((row) => row.textLimitNumeric > 0)).toBe(true);
    expect(
      rows.some((row) => row.platform === "x" && row.textLimitNumeric === 280)
    ).toBe(true);
    expect(
      rows.some(
        (row) => row.platform === "bluesky" && row.textLimitNumeric === 300
      )
    ).toBe(true);
  });

  it("produces a clean Markdown mirror and is wired into sitemap and llms.txt", () => {
    const md = platformSpecsMarkdown("https://peal.social");
    const page = platformSpecsPage("en");
    const sitemapPaths = siteSitemapRoutes().map((route) => route.path);
    const llms = llmsTxt("https://peal.social");

    expect(md).toContain(page.title);
    expect(md).toContain("| Platform | Text Limit |");
    expect(sitemapPaths).toContain("platform-specs");
    expect(llms).toContain("https://peal.social/platform-specs.md");
  });
});
