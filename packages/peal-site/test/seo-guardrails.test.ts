import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { hasProhibitedBrandToken } from "peal-ui/lib/site/seo-hygiene";
import { describe, expect, it } from "vitest";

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

describe("peal-site CI SEO and AEO guardrails", () => {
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
