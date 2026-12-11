// Formats and lints a set of files (typically git-staged files invoked by
// `hk.pkl` pre-commit, or changed files invoked by `scripts/local-pre-push.ts`),
// routing each file to either the Ultracite or Effect lint/format regime.
// Both lints run their type-aware rules on tsrs (`effect-tsgo --tsrs-lint`),
// once for every file: hk runs this step unbatched, since each Oxlint
// process loads the TypeScript program of the files it lints.
//
// Usage:
//   bun scripts/hk-staged.ts [--fix] <file...>
import { existsSync } from "node:fs";
import path from "node:path";

import { alchemyPackages, generated, parked } from "../oxfmt.config.ts";
import { effectLintCommand } from "./lint-effect.ts";

const repoRoot = path.join(import.meta.dirname, "..");

const formattableExts = new Set([
  ".cjs",
  ".css",
  ".html",
  ".js",
  ".json",
  ".jsonc",
  ".jsx",
  ".md",
  ".mdx",
  ".mjs",
  ".ts",
  ".tsx",
  ".yaml",
  ".yml",
]);

const lintableExts = new Set([
  ".cjs",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".mts",
  ".ts",
  ".tsx",
]);

const normalizePath = (file: string): string => {
  const abs = path.isAbsolute(file) ? file : path.resolve(repoRoot, file);

  return path.relative(repoRoot, abs).replaceAll("\\", "/");
};

const matchesGlob = (file: string, pattern: string): boolean => {
  if (pattern.endsWith("/**")) {
    const prefix = pattern.slice(0, -3);

    return file === prefix || file.startsWith(`${prefix}/`);
  }

  return file === pattern;
};

const isIgnored = (file: string): boolean => {
  if (
    file.startsWith("../") ||
    file.startsWith(".repos/") ||
    file === ".repos"
  ) {
    return true;
  }

  for (const pattern of [...generated, ...parked]) {
    if (matchesGlob(file, pattern)) {
      return true;
    }
  }

  return false;
};

const isAlchemyFile = (file: string): boolean =>
  alchemyPackages.some((pattern) => matchesGlob(file, pattern));

interface PartitionedFiles {
  readonly effectFormat: readonly string[];
  readonly effectLint: readonly string[];
  readonly ultraciteFormat: readonly string[];
  readonly ultraciteLint: readonly string[];
}

interface MutableBuckets {
  readonly effectFormat: string[];
  readonly effectLint: string[];
  readonly ultraciteFormat: string[];
  readonly ultraciteLint: string[];
}

const routeFile = (file: string, buckets: MutableBuckets): void => {
  const ext = path.extname(file).toLowerCase();

  if (isAlchemyFile(file)) {
    if (lintableExts.has(ext)) {
      buckets.effectFormat.push(file);
      buckets.effectLint.push(file);
    }

    return;
  }

  if (formattableExts.has(ext)) {
    buckets.ultraciteFormat.push(file);
  }

  if (lintableExts.has(ext)) {
    buckets.ultraciteLint.push(file);
  }
};

export const partitionStagedFiles = (
  rawFiles: readonly string[]
): PartitionedFiles => {
  const buckets: MutableBuckets = {
    effectFormat: [],
    effectLint: [],
    ultraciteFormat: [],
    ultraciteLint: [],
  };

  for (const raw of rawFiles) {
    const file = normalizePath(raw);

    if (!isIgnored(file) && existsSync(path.join(repoRoot, file))) {
      routeFile(file, buckets);
    }
  }

  return buckets;
};

const runStep = (cmd: readonly string[]): number =>
  Bun.spawnSync([...cmd], {
    cwd: repoRoot,
    env: process.env,
    stderr: "inherit",
    stdout: "inherit",
  }).exitCode;

const main = (): void => {
  const args = process.argv.slice(2);
  const fix = args.includes("--fix");
  const files = args.filter((arg) => arg !== "--fix");

  if (files.length === 0) {
    return;
  }

  const buckets = partitionStagedFiles(files);
  const fmtFlag = fix ? [] : ["--check"];
  const lintFlag = fix ? ["--fix"] : [];
  const effectTsgo = path.join(repoRoot, "node_modules", ".bin", "effect-tsgo");
  const failures: string[] = [];

  const steps: readonly {
    readonly cmd: readonly string[];
    readonly label: string;
  }[] = [
    ...(buckets.ultraciteFormat.length > 0
      ? [
          {
            cmd: [
              "bun",
              "fmt",
              "--no-script",
              "--config=oxfmt.config.ts",
              ...fmtFlag,
              ...buckets.ultraciteFormat,
            ],
            label: "format (ultracite)",
          },
        ]
      : []),
    ...(buckets.effectFormat.length > 0
      ? [
          {
            cmd: [
              "bun",
              "fmt",
              "--no-script",
              "--config=oxfmt.effect.config.ts",
              ...fmtFlag,
              ...buckets.effectFormat,
            ],
            label: "format (effect)",
          },
        ]
      : []),
    ...(buckets.ultraciteLint.length > 0
      ? [
          {
            cmd: [
              effectTsgo,
              "--tsrs-lint",
              "oxlint",
              "--deny-warnings",
              ...lintFlag,
              ...buckets.ultraciteLint,
            ],
            label: "lint (ultracite)",
          },
        ]
      : []),
    ...(buckets.effectLint.length > 0
      ? [
          {
            cmd: effectLintCommand(buckets.effectLint, { fix }),
            label: "lint (effect)",
          },
        ]
      : []),
  ];

  for (const step of steps) {
    if (runStep(step.cmd) !== 0) {
      failures.push(step.label);
    }
  }

  if (failures.length > 0) {
    process.stderr.write(`hk-staged failed: ${failures.join(", ")}\n`);
    process.exitCode = 1;
  }
};

if (import.meta.main) {
  main();
}
