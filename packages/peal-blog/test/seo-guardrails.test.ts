import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { hasProhibitedBrandToken } from "peal-ui/lib/site/seo-hygiene";
import { describe, expect, it } from "vitest";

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
  it("contains zero prohibited third-party product strings in tracked blog files", () => {
    const files: string[] = [];

    scanDirectory(packageRoot, files);

    const hits = files.filter((filePath) =>
      hasProhibitedBrandToken(readFileSync(filePath, "utf-8"))
    );

    expect(hits).toEqual([]);
  });
});
