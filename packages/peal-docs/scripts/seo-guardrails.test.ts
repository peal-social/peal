import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { PlatformSchema } from "peal-contract/platform";
import { freeAccountsOf, rateCard } from "peal-contract/rate-card";
import {
  hasProhibitedBrandToken,
  robotsTxtIssues,
} from "peal-ui/lib/site/seo-hygiene";

import { platformVariables } from "../platform-variables.ts";
import { pricingVariables } from "../pricing-variables.ts";

const packageRoot = path.resolve(import.meta.dirname, "..");

const skippedDirs = new Set([".blume", "dist", "node_modules"]);
const scannedExt = new Set([".html", ".json", ".md", ".mdx", ".ts", ".txt"]);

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

describe("peal-docs CI SEO and AEO guardrails", () => {
  it("keeps docs robots.txt open to search and user-triggered AI bots", () => {
    const robots = readFileSync(
      path.join(packageRoot, "public/robots.txt"),
      "utf-8"
    );

    expect(
      robotsTxtIssues(robots, ["https://docs.peal.social/sitemap.xml"])
    ).toEqual([]);
  });

  it("keeps docs pricing variables and platform variables synced with peal-contract", () => {
    const freeAccounts = String(freeAccountsOf(rateCard));

    expect(pricingVariables["free-accounts"]).toBe(freeAccounts);
    expect(Object.keys(platformVariables).length).toBeGreaterThanOrEqual(
      PlatformSchema.literals.length
    );
  });

  it("contains zero prohibited third-party product strings in tracked docs files", () => {
    const files: string[] = [];

    scanDirectory(packageRoot, files);

    const hits = files.filter((filePath) =>
      hasProhibitedBrandToken(readFileSync(filePath, "utf-8"))
    );

    expect(hits).toEqual([]);
  });
});
