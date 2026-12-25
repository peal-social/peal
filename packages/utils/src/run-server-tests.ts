// Runs `packages/server` unit tests across balanced, isolated Bun worker processes.
// Targeted runs (passing a file path or filter flag) pass straight through to a single `bun test`.
import { readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { spawnCapture } from "./lib/async.ts";
import { normalizeRepoPath } from "./lib/git.ts";
import { REPO_ROOT } from "./lib/repo.ts";

export interface TestFileWeight {
  readonly bytes: number;
  readonly file: string;
}

const MAX_WORKERS = 4;

// Known heavy test weights (milliseconds, derived from CI unit-suite profiles)
// so LPT bin-packing spreads the longest files across separate worker processes.
const KNOWN_HEAVY_FILE_WEIGHT_MS: ReadonlyMap<string, number> = new Map([
  ["ad-change-approval.test.ts", 2300],
  ["auth-2fa-and-delete-user.test.ts", 2740],
  ["backup-crypto.pbt.test.ts", 6230],
  ["composer-preserved-parts.test.ts", 1490],
  ["domain-sync.test.ts", 2600],
  ["live-read-access.test.ts", 1390],
  ["oauth-grants.test.ts", 5500],
  ["outbound-mail-limits.test.ts", 1380],
  ["outbound-pinned-connection.test.ts", 4440],
  ["owner-mail-limits.test.ts", 4520],
  ["postgres-runtime-durability.test.ts", 8130],
  ["post-dispatch-fairness.test.ts", 2660],
  ["publish-media-memory.test.ts", 2080],
  ["publish-turns.test.ts", 2260],
  ["request-limits.test.ts", 5640],
  ["review-approvals.test.ts", 2490],
  ["saml-domain-binding.test.ts", 4610],
  ["scim-lifecycle.test.ts", 4460],
  ["scim-provisioning.test.ts", 1650],
  ["session-second-factor.test.ts", 1510],
  ["worker-retry-and-isolation.test.ts", 1310],
]);

const PASSTHROUGH_FLAGS: ReadonlySet<string> = new Set([
  "-t",
  "--bail",
  "--only",
  "--test-name-pattern",
  "--timeout",
  "--watch",
]);

const EXCLUDED_SUFFIXES: readonly string[] = [
  ".browser.ts",
  ".system.ts",
  ".tear.ts",
];

/**
 * Resolves worker count: honors explicit positive integer `PEAL_TEST_WORKERS`,
 * otherwise caps at 4 (half of CPUs locally to keep 24 GB Macs responsive).
 */
export const resolveWorkerCount = (
  envValue: string | undefined,
  cpuCount: number,
  isCi: boolean
): number => {
  const trimmed = envValue?.trim();

  if (trimmed !== undefined && trimmed.length > 0) {
    const parsed = Number(trimmed);

    if (Number.isInteger(parsed) && parsed >= 1) {
      return Math.min(Math.max(1, cpuCount), parsed);
    }
  }

  const safeCpus = Math.max(1, cpuCount);

  return isCi
    ? Math.min(MAX_WORKERS, safeCpus)
    : Math.min(MAX_WORKERS, Math.max(1, Math.floor(safeCpus / 2)));
};

const weightOf = (entry: TestFileWeight): number => {
  const baseName = path.basename(entry.file);
  const knownMs = KNOWN_HEAVY_FILE_WEIGHT_MS.get(baseName);

  // Combine known CI duration (when profiled) with file size as a stable tie-breaker.
  return (knownMs ?? 150) * 1000 + entry.bytes;
};

/**
 * Deterministic LPT (Longest Processing Time) greedy bin-packing across `workerCount` buckets.
 */
export const partitionTestFiles = (
  files: readonly TestFileWeight[],
  workerCount: number
): readonly (readonly string[])[] => {
  if (files.length === 0) {
    return [];
  }

  const count = Math.max(1, Math.min(Math.trunc(workerCount), files.length));

  const sorted = files.toSorted((left, right) => {
    const weightDelta = weightOf(right) - weightOf(left);

    if (weightDelta !== 0) {
      return weightDelta;
    }

    return left.file < right.file ? -1 : Number(left.file > right.file);
  });

  const buckets: { files: string[]; load: number }[] = Array.from(
    { length: count },
    () => ({ files: [], load: 0 })
  );

  for (const entry of sorted) {
    let lightestIndex = 0;
    let lightestLoad = buckets[0]?.load ?? 0;

    for (let index = 1; index < buckets.length; index += 1) {
      const candidateLoad = buckets[index]?.load ?? 0;

      if (candidateLoad < lightestLoad) {
        lightestIndex = index;
        lightestLoad = candidateLoad;
      }
    }

    const bucket = buckets[lightestIndex];

    if (bucket !== undefined) {
      bucket.files.push(entry.file);
      bucket.load += weightOf(entry);
    }
  }

  return buckets.map((bucket) => bucket.files.toSorted());
};

const shouldPassThrough = (argv: readonly string[]): boolean => {
  for (const arg of argv) {
    if (arg === "--") {
      continue;
    }

    if (PASSTHROUGH_FLAGS.has(arg)) {
      return true;
    }

    if (
      arg.startsWith("--test-name-pattern=") ||
      arg.startsWith("--bail=") ||
      arg.startsWith("--timeout=") ||
      arg.endsWith(".test.ts") ||
      !arg.startsWith("-")
    ) {
      return true;
    }
  }

  return false;
};

const collectServerTestFiles = (
  serverDir: string,
  testDir: string
): readonly TestFileWeight[] => {
  const entries = readdirSync(testDir, {
    recursive: true,
    withFileTypes: true,
  });

  const results: TestFileWeight[] = [];

  for (const entry of entries) {
    if (!entry.isFile()) {
      continue;
    }

    if (
      !entry.name.endsWith(".test.ts") ||
      EXCLUDED_SUFFIXES.some((suffix) => entry.name.endsWith(suffix))
    ) {
      continue;
    }

    const fullPath = path.join(entry.parentPath, entry.name);
    const relative = normalizeRepoPath(path.relative(serverDir, fullPath));
    results.push({ bytes: statSync(fullPath).size, file: relative });
  }

  return results.toSorted((left, right) =>
    left.file < right.file ? -1 : Number(left.file > right.file)
  );
};

const parseBunTestCount = (output: string, label: string): number => {
  const pattern = new RegExp(`(?<count>\\d+)\\s+${label}\\b`, "u");
  const match = pattern.exec(output);

  return match?.groups?.["count"] === undefined
    ? 0
    : Number(match.groups["count"]);
};

const main = async (): Promise<void> => {
  const serverDir = path.join(REPO_ROOT, "packages/server");

  const preloadPath = path.join(
    REPO_ROOT,
    "packages/utils/src/test-preload.ts"
  );

  const rawArgs = process.argv.slice(2).filter((arg) => arg !== "--");

  if (shouldPassThrough(rawArgs)) {
    const proc = Bun.spawn(
      ["bun", "test", "--preload", preloadPath, ...rawArgs],
      {
        cwd: serverDir,
        env: process.env,
        stderr: "inherit",
        stdout: "inherit",
      }
    );

    process.exitCode = await proc.exited;

    return;
  }

  const testDir = path.join(serverDir, "test");
  const files = collectServerTestFiles(serverDir, testDir);
  const isCi = process.env["CI"] !== undefined && process.env["CI"] !== "";

  const workerCount = Math.min(
    files.length,
    resolveWorkerCount(
      process.env["PEAL_TEST_WORKERS"],
      os.availableParallelism(),
      isCi
    )
  );

  const buckets = partitionTestFiles(files, workerCount);
  const startedAt = performance.now();

  const results = await Promise.all(
    buckets.map(async (bucket, index) => {
      const workerStart = performance.now();

      const outcome = await spawnCapture({
        cmd: ["bun", "test", "--preload", preloadPath, ...bucket, ...rawArgs],
        cwd: serverDir,
        env: process.env,
      });

      return {
        durationMs: Math.round(performance.now() - workerStart),
        fileCount: bucket.length,
        index: index + 1,
        ...outcome,
      };
    })
  );

  const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(2);
  let totalPass = 0;
  let totalSkip = 0;
  let totalFail = 0;

  for (const result of results) {
    totalPass += parseBunTestCount(result.output, "pass");
    totalSkip += parseBunTestCount(result.output, "skip");
    totalFail += parseBunTestCount(result.output, "fail");
  }

  const failed = results.filter((result) => result.exitCode !== 0);

  for (const result of failed) {
    process.stderr.write(
      `\n--- [server:test] worker ${String(result.index)}/${String(results.length)} FAILED (exit ${String(result.exitCode)}, ${String(result.fileCount)} files, ${(result.durationMs / 1000).toFixed(2)}s) ---\n`
    );
    process.stderr.write(`${result.output}\n`);
  }

  const workerTimings = results
    .map(
      (result) =>
        `w${String(result.index)}=${(result.durationMs / 1000).toFixed(1)}s(${String(result.fileCount)})`
    )
    .join(" ");

  process.stdout.write(
    `[server:test] ${String(files.length)} files across ${String(results.length)} workers in ${elapsedSec}s (${String(totalPass)} pass, ${String(totalSkip)} skip, ${String(totalFail)} fail) [${workerTimings}]\n`
  );

  if (failed.length > 0) {
    process.exitCode = 1;
  }
};

if (import.meta.main) {
  await main();
}
