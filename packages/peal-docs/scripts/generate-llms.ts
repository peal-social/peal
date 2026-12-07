// Generates hierarchical `llms.txt` indexes for Peal documentation:
//   - Root `public/llms.txt`: concise "index of indexes" with a curated
//     `## Start here` block (6–8 essential links), links to every section-level
//     `llms.txt`, the OpenAPI spec, RSS feed, and `.md` / `Accept: text/markdown`
//     retrieval guidance.
//   - Section-level `public/<section>/llms.txt`: uniform breadcrumb header and
//     clean `.md` URLs for every page in that section (including `/reference/llms.txt`
//     generated directly from `peal-contract/out/openapi.json` using Blume's slug rules).
//
// Usage:
//   bun scripts/generate-llms.ts --dry-run [--site https://docs.peal.social]
//   bun scripts/generate-llms.ts --write [--out-dir <publicDir>] [--site <url>]
//   bun scripts/generate-llms.ts --check [--out-dir <publicDir>] [--site <url>]
import path from "node:path";

import { parseFlagValue, runGeneratedFileSync } from "./lib/cli-utils.ts";
import {
  defaultDocsDir,
  defaultPublicDir,
  defaultSiteOrigin,
  generateLlmsFiles,
} from "./lib/llms.ts";

const resolveDir = (flagValue: string | undefined, fallback: string): string =>
  flagValue === undefined ? fallback : path.resolve(flagValue);

const resolveSiteOrigin = (args: readonly string[]): string =>
  parseFlagValue(args, "--site") ??
  process.env["DOCS_SITE_URL"]?.trim() ??
  defaultSiteOrigin;

const main = () => {
  const args = process.argv.slice(2);

  const outDir = resolveDir(
    parseFlagValue(args, "--out-dir"),
    defaultPublicDir
  );

  const docsDir = resolveDir(
    parseFlagValue(args, "--docs-dir"),
    defaultDocsDir
  );

  const files = generateLlmsFiles({
    docsDir,
    siteOrigin: resolveSiteOrigin(args),
  });

  runGeneratedFileSync(files, {
    baseDir: outDir,
    modeCheck: args.includes("--check"),
    modeWrite: args.includes("--write"),
    outOfDateMessage: "Hierarchical llms.txt files are out of date",
  });
};

if (import.meta.main) {
  main();
}
