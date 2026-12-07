// Syncs canonical English release notes from `packages/peal-site/src/content/changelog/en`
// into Blume `type: changelog` MDX pages plus `changelog/index.mdx`
// (`<Changelog />` + `/changelog/rss.xml` link).
//
// Usage:
//   bun scripts/sync-changelog.ts --dry-run
//   bun scripts/sync-changelog.ts --write [--docs-dir <path>]
//   bun scripts/sync-changelog.ts --check [--docs-dir <path>]
import path from "node:path";

import { defaultDocsRoot, defaultSourceRoot } from "./lib/changelog-source.ts";
import { buildChangelogFiles } from "./lib/changelog.ts";
import { parseFlagValue, runGeneratedFileSync } from "./lib/cli-utils.ts";

const resolveDir = (flagValue: string | undefined, fallback: string): string =>
  flagValue === undefined ? fallback : path.resolve(flagValue);

const main = () => {
  const args = process.argv.slice(2);

  const docsDir = resolveDir(
    parseFlagValue(args, "--docs-dir"),
    defaultDocsRoot
  );

  const sourceDir = resolveDir(
    parseFlagValue(args, "--source-dir"),
    defaultSourceRoot
  );

  const files = buildChangelogFiles(sourceDir);

  runGeneratedFileSync(files, {
    baseDir: docsDir,
    modeCheck: args.includes("--check"),
    modeWrite: args.includes("--write"),
    outOfDateMessage:
      "Changelog MDX files are out of sync with packages/peal-site/src/content/changelog",
  });
};

if (import.meta.main) {
  main();
}
