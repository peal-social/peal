import { describe, expect, it } from "bun:test";
import path from "node:path";

import {
  balanceShards,
  classifyTestFile,
  decodeTimings,
  discoverTestFiles,
  verifyShardCoverage,
} from "./test-shards.ts";

const repoRoot = path.join(import.meta.dirname, "..");

describe("test sharding", () => {
  it("balances files by recorded timings, heaviest first", () => {
    const timings = new Map<string, number>([
      ["a.test.ts", 10_000],
      ["b.test.ts", 8000],
      ["c.test.ts", 6000],
      ["d.test.ts", 5000],
      ["e.test.ts", 3000],
    ]);

    const files = [...timings.keys()];
    const record = Object.fromEntries(timings);
    const shards = balanceShards(files, 2, record);

    expect(shards).toHaveLength(2);
    expect(verifyShardCoverage(files, shards)).toEqual({
      duplicates: [],
      extra: [],
      missing: [],
    });

    const loadOf = (bucket: readonly string[]) =>
      bucket.reduce((sum, file) => sum + (timings.get(file) ?? 0), 0);

    expect(
      Math.abs(loadOf(shards[0] ?? []) - loadOf(shards[1] ?? []))
    ).toBeLessThanOrEqual(2000);
  });

  it("proves every discovered workspace test file is covered across shards with zero omissions or duplicates", async () => {
    const allFiles = await discoverTestFiles(repoRoot);
    expect(allFiles.length).toBeGreaterThan(500);

    const timingsPath = path.join(repoRoot, ".github", "ci-test-timings.json");
    const timingsFile = Bun.file(timingsPath);

    const timings = (await timingsFile.exists())
      ? decodeTimings(await timingsFile.text()).files
      : {};

    const unit = allFiles.filter((file) => classifyTestFile(file) === "unit");

    const server = allFiles.filter(
      (file) => classifyTestFile(file) === "server"
    );

    const prove = allFiles.filter((file) => classifyTestFile(file) === "prove");

    const allShards = [
      ...balanceShards(unit, 2, timings),
      ...balanceShards(server, 4, timings),
      ...balanceShards(prove, 2, timings),
    ];

    expect(verifyShardCoverage(allFiles, allShards)).toEqual({
      duplicates: [],
      extra: [],
      missing: [],
    });
  });
});
