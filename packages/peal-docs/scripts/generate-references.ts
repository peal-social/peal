// Single-source-of-truth Markdown/MDX reference generator for Peal docs:
//   - Error codes catalog (`peal-contract/ErrorCatalogue`)
//   - Webhook events catalog (`peal-contract/WebhooksGroup`,
//     `peal-domain/webhooks/src/Event/{Catalogue,Samples}.ts`, and real server
//     emitters in `packages/peal-server/src/`)
//   - CLI reference (`packages/peal-cli/out/help.txt`)
//   - MCP tools reference (`packages/peal-mcp/out/tools.json`,
//     `packages/peal-mcp/src/{ProviderPolicy,ToolCatalog}.ts`)
//
// Usage:
//   bun scripts/generate-references.ts --dry-run
//   bun scripts/generate-references.ts --write [--out-dir <dir>]
//   bun scripts/generate-references.ts --check [--out-dir <dir>]
//   bun scripts/generate-references.ts --stdout --only errors|webhooks|cli|mcp
import { writeFileSync } from "node:fs";
import path from "node:path";

import {
  parseFlagValue,
  readOptionalUtf8,
  reportStaleFiles,
  syncFilesToDir,
} from "./lib/cli-utils.ts";
import {
  embeddedReferencePath,
  generateAllReferences,
  generatedMarkerPrefix,
  isReferenceKind,
  normalizeGeneratedMarkdown,
} from "./lib/references.ts";
import type {
  GeneratedReferenceItem,
  ReferenceKind,
} from "./lib/references.ts";

const findMarkerIndex = (content: string | undefined): number =>
  content === undefined ? -1 : content.indexOf(generatedMarkerPrefix);

const isEmbeddedOutOfDate = (
  current: string | undefined,
  markerIndex: number,
  expected: string
): boolean => {
  if (current === undefined || markerIndex === -1) {
    return true;
  }

  return (
    normalizeGeneratedMarkdown(current.slice(markerIndex)) !==
    normalizeGeneratedMarkdown(expected)
  );
};

const writeEmbeddedReference = (
  targetPath: string,
  current: string | undefined,
  markerIndex: number,
  content: string
): void => {
  if (current === undefined || markerIndex === -1) {
    throw new Error(
      `Missing generated marker in ${targetPath}; add ${generatedMarkerPrefix} ... */} before running --write.`
    );
  }

  writeFileSync(
    targetPath,
    `${current.slice(0, markerIndex)}${content}`,
    "utf-8"
  );
  console.log(`Updated ${targetPath}`);
};

const syncEmbeddedItem = (
  item: GeneratedReferenceItem,
  modeCheck: boolean
): string | undefined => {
  const targetPath = embeddedReferencePath(item.kind);
  const current = readOptionalUtf8(targetPath);
  const markerIndex = findMarkerIndex(current);

  if (modeCheck) {
    return isEmbeddedOutOfDate(current, markerIndex, item.content)
      ? targetPath
      : undefined;
  }

  writeEmbeddedReference(targetPath, current, markerIndex, item.content);

  return undefined;
};

const syncEmbeddedReferences = (
  outputs: readonly GeneratedReferenceItem[],
  modeCheck: boolean
): readonly string[] =>
  outputs.flatMap((item) => {
    const stalePath = syncEmbeddedItem(item, modeCheck);

    return stalePath === undefined ? [] : [stalePath];
  });

const printReferenceDryRun = (
  outputs: readonly GeneratedReferenceItem[]
): void => {
  for (const item of outputs) {
    const lineCount = item.content.split("\n").length;

    console.log(
      `[dry-run] ${item.relativePath} (${item.kind}/${item.locale}, ${lineCount} lines)`
    );
  }
};

const writeStdoutOutputs = (
  outputs: readonly GeneratedReferenceItem[]
): void => {
  for (const item of outputs) {
    process.stdout.write(item.content);
  }
};

const resolveKinds = (
  onlyFlag: string | undefined
): readonly ReferenceKind[] =>
  onlyFlag !== undefined && isReferenceKind(onlyFlag)
    ? [onlyFlag]
    : ["errors", "webhooks", "cli", "mcp"];

const runSync = (
  outputs: readonly GeneratedReferenceItem[],
  outDirFlag: string | undefined,
  modeCheck: boolean
): void => {
  const stale =
    outDirFlag === undefined
      ? syncEmbeddedReferences(outputs, modeCheck)
      : syncFilesToDir(outputs, path.resolve(outDirFlag), modeCheck, true);

  if (modeCheck) {
    reportStaleFiles(stale, "Generated references are out of date");
  }
};

const main = () => {
  const args = process.argv.slice(2);
  const modeWrite = args.includes("--write");
  const modeCheck = args.includes("--check");

  const outputs = generateAllReferences({
    kinds: resolveKinds(parseFlagValue(args, "--only")),
  });

  if (args.includes("--stdout")) {
    writeStdoutOutputs(outputs);

    return;
  }

  if (!modeWrite && !modeCheck) {
    printReferenceDryRun(outputs);

    return;
  }

  runSync(outputs, parseFlagValue(args, "--out-dir"), modeCheck);
};

if (import.meta.main) {
  main();
}
