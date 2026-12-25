import { describe, expect, it } from "bun:test";

import {
  partitionTestFiles,
  resolveWorkerCount,
} from "../src/run-server-tests.ts";
import type { TestFileWeight } from "../src/run-server-tests.ts";

describe("parallel server test runner (packages/utils/src/run-server-tests.ts)", () => {
  it("resolves worker count from CI, local CPU headroom, and explicit env overrides", () => {
    expect(resolveWorkerCount(undefined, 4, true)).toBe(4);
    expect(resolveWorkerCount(undefined, 2, true)).toBe(2);
    expect(resolveWorkerCount(undefined, 14, false)).toBe(4);
    expect(resolveWorkerCount(undefined, 4, false)).toBe(2);
    expect(resolveWorkerCount(undefined, 1, false)).toBe(1);
    expect(resolveWorkerCount("1", 14, false)).toBe(1);
    expect(resolveWorkerCount("3", 4, true)).toBe(3);
    expect(resolveWorkerCount("99", 4, true)).toBe(4);
    expect(resolveWorkerCount("invalid", 4, true)).toBe(4);
    expect(resolveWorkerCount("0", 4, true)).toBe(4);
  });

  it("assigns every file exactly once and spreads heavy files across distinct workers", () => {
    const sample: readonly TestFileWeight[] = [
      { bytes: 40_000, file: "test/postgres-runtime-durability.test.ts" },
      { bytes: 30_000, file: "test/request-limits.test.ts" },
      { bytes: 20_000, file: "test/oauth-grants.test.ts" },
      { bytes: 15_000, file: "test/backup-crypto.pbt.test.ts" },
      { bytes: 2000, file: "test/alpha.test.ts" },
      { bytes: 2000, file: "test/beta.test.ts" },
      { bytes: 2000, file: "test/gamma.test.ts" },
      { bytes: 2000, file: "test/delta.test.ts" },
    ];

    const buckets = partitionTestFiles(sample, 4);

    expect(buckets).toHaveLength(4);

    const flat = buckets.flat();

    expect(flat).toHaveLength(sample.length);
    expect(new Set(flat)).toEqual(new Set(sample.map((entry) => entry.file)));

    const heavy = [
      "test/postgres-runtime-durability.test.ts",
      "test/request-limits.test.ts",
      "test/oauth-grants.test.ts",
      "test/backup-crypto.pbt.test.ts",
    ];

    const heavyBuckets = heavy.map((file) =>
      buckets.findIndex((bucket) => bucket.includes(file))
    );

    expect(new Set(heavyBuckets).size).toBe(4);
  });

  it("handles workerCount=1, workerCount > fileCount, and empty input", () => {
    const sample: readonly TestFileWeight[] = [
      { bytes: 100, file: "test/a.test.ts" },
      { bytes: 200, file: "test/b.test.ts" },
    ];

    expect(partitionTestFiles([], 4)).toEqual([]);
    expect(partitionTestFiles(sample, 1)).toEqual([
      ["test/a.test.ts", "test/b.test.ts"],
    ]);
    expect(partitionTestFiles(sample, 8)).toHaveLength(2);
  });
});
