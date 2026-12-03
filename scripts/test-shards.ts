// Deterministic LPT (longest-processing-time-first) shard balancer for `bun test`.
// Uses per-file durations recorded by `bun test --timings=... --update-timings`
// on main (.github/ci-test-timings.json) so shards stay balanced as suites grow,
// and proves that shards 1..N form an exact partition of all discovered files.
import path from "node:path";

import { Schema } from "effect";

export const testGroups = ["unit", "server", "prove"] as const;

export type TestGroup = (typeof testGroups)[number];

export interface TimingsFile {
  readonly files: Readonly<Record<string, number>>;
  readonly version: number;
}

const TimingsSchema = Schema.fromJsonString(
  Schema.Struct({
    files: Schema.Record(Schema.String, Schema.Number),
    version: Schema.Number,
  })
);

export const decodeTimings = Schema.decodeUnknownSync(TimingsSchema);

/** Default estimate (ms) for a new test file not yet recorded in timings. */
const DEFAULT_DURATION_MS = 1000;

/**
 * Classifies a workspace test file into its execution group:
 * - `prove`: SMT solver proofs (`*.prove.test.ts`)
 * - `server`: `packages/peal-server/test/**` (needs throwaway Postgres)
 * - `unit`: every other workspace test file (excluding parked `peal-load` and `peal-docs/scripts`)
 */
export const classifyTestFile = (relativePath: string): TestGroup => {
  if (relativePath.endsWith(".prove.test.ts")) {
    return "prove";
  }

  if (relativePath.startsWith("packages/peal-server/")) {
    return "server";
  }

  return "unit";
};

/** Discovers every workspace test file (sorted) excluding parked packages and node_modules. */
export const discoverTestFiles = async (
  repoRoot: string
): Promise<readonly string[]> => {
  const found: string[] = [];

  for await (const file of new Bun.Glob("packages/**/*.test.{ts,tsx}").scan({
    cwd: repoRoot,
  })) {
    if (
      file.includes("/node_modules/") ||
      file.startsWith("packages/peal-load/") ||
      file.startsWith("packages/peal-docs/scripts/")
    ) {
      continue;
    }

    found.push(file.split(path.sep).join("/"));
  }

  return found.toSorted();
};

/**
 * Assigns every file in `files` to one of `totalShards` buckets using LPT
 * (heaviest file first -> lightest bucket, tie-breaking deterministically by
 * file path). Returns an array of length `totalShards`, 0-indexed.
 */
export const balanceShards = (
  files: readonly string[],
  totalShards: number,
  timings: Readonly<Record<string, number>>
): readonly (readonly string[])[] => {
  if (!Number.isInteger(totalShards) || totalShards < 1) {
    throw new Error(`Invalid shard count: ${totalShards}`);
  }

  const buckets: string[][] = Array.from({ length: totalShards }, () => []);
  const loads: number[] = Array.from({ length: totalShards }, () => 0);

  const weighted = [...files].toSorted((left, right) => {
    const diff =
      (timings[right] ?? DEFAULT_DURATION_MS) -
      (timings[left] ?? DEFAULT_DURATION_MS);

    return diff === 0 ? left.localeCompare(right) : diff;
  });

  for (const file of weighted) {
    let lightestIndex = 0;

    for (let index = 1; index < totalShards; index += 1) {
      if ((loads[index] ?? 0) < (loads[lightestIndex] ?? 0)) {
        lightestIndex = index;
      }
    }

    buckets[lightestIndex]?.push(file);
    loads[lightestIndex] =
      (loads[lightestIndex] ?? 0) + (timings[file] ?? DEFAULT_DURATION_MS);
  }

  return buckets;
};

export interface ShardCoverage {
  readonly duplicates: readonly string[];
  readonly extra: readonly string[];
  readonly missing: readonly string[];
}

/**
 * Verifies that `shards` form an exact partition of `expected`: every expected
 * file appears in exactly one shard, with no missing and no extra files.
 */
export const verifyShardCoverage = (
  expected: readonly string[],
  shards: readonly (readonly string[])[]
): ShardCoverage => {
  const expectedSet = new Set(expected);
  const seen = new Set<string>();
  const duplicates: string[] = [];
  const extra: string[] = [];

  for (const shard of shards) {
    for (const file of shard) {
      if (!expectedSet.has(file)) {
        extra.push(file);
      }

      if (seen.has(file)) {
        duplicates.push(file);
      }

      seen.add(file);
    }
  }

  const missing = expected.filter((file) => !seen.has(file));

  return { duplicates, extra, missing };
};
