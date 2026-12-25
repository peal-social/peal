// LPT size-balanced parallel test runner for `@peal/app`.
// Preserves `--isolate` and `--preload ../../packages/utils/src/test-preload.ts` on every
// shard, and passes targeted CLI args directly through to a single `bun test` process.
import { existsSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { spawnCapture } from "./lib/async.ts";
import { REPO_ROOT } from "./lib/repo.ts";

const PRELOAD_PATH = "../../packages/utils/src/test-preload.ts";
const TEST_FILE_PATTERN = /\.(?:test|spec)\.[tj]sx?$/u;
const PASS_COUNT_PATTERN = /^\s*(?<count>\d+)\s+pass$/gmu;

export interface AppTestFile {
  readonly file: string;
  readonly size: number;
}

interface ShardBucket {
  readonly files: string[];
  totalSize: number;
}

interface ShardOutcome {
  readonly exitCode: number;
  readonly output: string;
  readonly shardIndex: number;
}

/**
 * Resolves parallel worker count from `PEAL_APP_TEST_WORKERS`, CPU count, and CI mode.
 */
export const resolveWorkerCount = (
  envValue: string | undefined,
  cpuCount: number,
  isCi: boolean
): number => {
  if (envValue !== undefined && /^[1-9]\d*$/u.test(envValue.trim())) {
    const parsed = Math.trunc(Number(envValue.trim()));

    return Math.max(1, Math.min(8, parsed));
  }

  if (isCi) {
    return Math.min(4, Math.max(1, cpuCount));
  }

  return Math.min(4, Math.max(2, Math.floor(cpuCount / 3)));
};

const pickLightestBucket = (buckets: readonly ShardBucket[]): ShardBucket => {
  let [lightest] = buckets;

  for (const bucket of buckets) {
    if (lightest === undefined || bucket.totalSize < lightest.totalSize) {
      lightest = bucket;
    }
  }

  if (lightest === undefined) {
    throw new Error("Expected at least one shard bucket.");
  }

  return lightest;
};

/**
 * Partitions test files across `workerCount` shards using longest-processing-time-first
 * (file-size descending, path ascending for determinism) greedy balancing.
 */
export const partitionTestFiles = (
  entries: readonly AppTestFile[],
  workerCount: number
): readonly (readonly string[])[] => {
  if (entries.length === 0) {
    return [];
  }

  const count = Math.max(1, Math.min(workerCount, entries.length));

  const buckets: ShardBucket[] = Array.from({ length: count }, () => ({
    files: [],
    totalSize: 0,
  }));

  const ordered = [...entries].toSorted((a, b) =>
    a.size === b.size ? a.file.localeCompare(b.file) : b.size - a.size
  );

  for (const entry of ordered) {
    const target = pickLightestBucket(buckets);
    target.files.push(entry.file);
    target.totalSize += entry.size;
  }

  const shards: (readonly string[])[] = [];

  for (const bucket of buckets) {
    if (bucket.files.length > 0) {
      shards.push(bucket.files);
    }
  }

  return shards;
};

const collectTestFiles = (
  appDir: string,
  currentDir: string,
  out: AppTestFile[]
): void => {
  if (!existsSync(currentDir)) {
    return;
  }

  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);

    if (entry.isDirectory()) {
      collectTestFiles(appDir, fullPath, out);
    } else if (entry.isFile() && TEST_FILE_PATTERN.test(entry.name)) {
      const rel = path.relative(appDir, fullPath).replaceAll("\\", "/");
      out.push({ file: rel, size: statSync(fullPath).size });
    }
  }
};

const runPassthrough = (appDir: string, args: readonly string[]): number => {
  const proc = Bun.spawnSync(
    ["bun", "test", "--isolate", "--preload", PRELOAD_PATH, ...args],
    {
      cwd: appDir,
      stderr: "inherit",
      stdout: "inherit",
    }
  );

  return proc.exitCode ?? 1;
};

const runShards = async (
  appDir: string,
  shards: readonly (readonly string[])[]
): Promise<readonly ShardOutcome[]> =>
  await Promise.all(
    shards.map(async (files, shardIndex) => {
      const result = await spawnCapture({
        cmd: ["bun", "test", "--isolate", "--preload", PRELOAD_PATH, ...files],
        cwd: appDir,
        env: process.env,
      });

      return {
        exitCode: result.exitCode,
        output: result.output,
        shardIndex,
      };
    })
  );

const sumPassedTests = (outcomes: readonly ShardOutcome[]): number => {
  let total = 0;

  for (const outcome of outcomes) {
    for (const match of outcome.output.matchAll(PASS_COUNT_PATTERN)) {
      const count = match.groups?.["count"];

      if (count !== undefined) {
        total += Math.trunc(Number(count));
      }
    }
  }

  return total;
};

const stripLeadingSeparator = (argv: readonly string[]): readonly string[] =>
  argv[0] === "--" ? argv.slice(1) : argv;

const main = async (): Promise<void> => {
  const appDir = path.join(REPO_ROOT, "packages", "app");
  const args = stripLeadingSeparator(process.argv.slice(2));

  if (args.length > 0) {
    const exitCode = runPassthrough(appDir, args);

    if (exitCode !== 0) {
      process.exitCode = exitCode;
    }

    return;
  }

  const entries: AppTestFile[] = [];
  collectTestFiles(appDir, path.join(appDir, "test"), entries);
  collectTestFiles(appDir, path.join(appDir, "src"), entries);

  if (entries.length === 0) {
    process.stderr.write("[app-tests] no test files found in packages/app\n");
    process.exitCode = 1;

    return;
  }

  const workerCount = resolveWorkerCount(
    process.env["PEAL_APP_TEST_WORKERS"],
    os.cpus().length,
    Boolean(process.env["CI"])
  );

  const shards = partitionTestFiles(entries, workerCount);
  const startedAt = performance.now();
  const outcomes = await runShards(appDir, shards);
  const elapsed = ((performance.now() - startedAt) / 1000).toFixed(2);
  let failedCount = 0;

  for (const outcome of outcomes) {
    if (outcome.exitCode !== 0) {
      failedCount += 1;
      process.stderr.write(
        `\n--- [app-tests] FAILED shard ${String(outcome.shardIndex + 1)}/${String(shards.length)} ---\n${outcome.output}\n`
      );
    }
  }

  if (failedCount > 0) {
    process.stderr.write(
      `[app-tests] ${String(failedCount)}/${String(shards.length)} shard(s) failed in ${elapsed}s\n`
    );
    process.exitCode = 1;

    return;
  }

  const passedTests = sumPassedTests(outcomes);

  process.stdout.write(
    `[app-tests] ${String(passedTests)} pass across ${String(entries.length)} file(s) in ${String(shards.length)} shard(s) (${elapsed}s)\n`
  );
};

if (import.meta.main) {
  await main();
}
