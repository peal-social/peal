import { describe, expect, it } from "bun:test";

import {
  partitionTestFiles,
  resolveWorkerCount,
} from "../src/run-app-tests.ts";
import type { AppTestFile } from "../src/run-app-tests.ts";

describe("parallel @peal/app test runner (packages/utils/src/run-app-tests.ts)", () => {
  it("resolves worker count from env override, CI mode, and local CPU count", () => {
    expect(resolveWorkerCount("6", 12, false)).toBe(6);
    expect(resolveWorkerCount("20", 12, false)).toBe(8);
    expect(resolveWorkerCount("invalid", 14, false)).toBe(4);
    expect(resolveWorkerCount("0", 6, false)).toBe(2);
    expect(resolveWorkerCount(undefined, 2, true)).toBe(2);
    expect(resolveWorkerCount(undefined, 16, true)).toBe(4);
  });

  it("partitions files deterministically by descending size while preserving every file once", () => {
    const entries: readonly AppTestFile[] = [
      { file: "test/d.test.ts", size: 10 },
      { file: "test/a.test.ts", size: 100 },
      { file: "test/c.test.ts", size: 40 },
      { file: "test/b.test.ts", size: 90 },
      { file: "test/e.test.ts", size: 40 },
    ];

    const shards = partitionTestFiles(entries, 2);

    expect(shards.length).toBe(2);
    expect(shards.flat().toSorted()).toStrictEqual([
      "test/a.test.ts",
      "test/b.test.ts",
      "test/c.test.ts",
      "test/d.test.ts",
      "test/e.test.ts",
    ]);
    expect(partitionTestFiles(entries, 2)).toStrictEqual(shards);
    expect(partitionTestFiles([], 4)).toStrictEqual([]);
    expect(
      partitionTestFiles([entries[0] ?? { file: "x", size: 1 }], 4).length
    ).toBe(1);
  });
});
