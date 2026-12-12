import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";

import {
  discoverTypecheckProjects,
  partitionTypecheckProjects,
} from "./ci-typecheck.ts";
import { verifyShardCoverage } from "./test-shards.ts";

const hasPealWeb = existsSync(
  path.join(import.meta.dir, "..", "packages/peal-web/project.json")
);

describe("typecheck sharding", () => {
  it("covers every non-parked workspace project with a typecheck target exactly once", async () => {
    const all = await discoverTypecheckProjects();
    expect(all.length).toBeGreaterThan(35);

    const partition = partitionTypecheckProjects(all);
    expect(partition.server).toEqual(["peal-server"]);
    expect(partition.web).toEqual(hasPealWeb ? ["peal-web"] : []);
    expect(partition.docs).toEqual(["peal-docs"]);
    expect(partition.stacks).toContain("peal-stacks-app");
    expect(partition.domain.length).toBeGreaterThan(10);
    expect(partition.packages.length).toBeGreaterThan(5);

    const shards = [
      partition.server,
      partition.web,
      partition.docs,
      partition.stacks,
      partition.domain,
      partition.packages,
    ];

    expect(verifyShardCoverage(all, shards)).toEqual({
      duplicates: [],
      extra: [],
      missing: [],
    });
  });
});
