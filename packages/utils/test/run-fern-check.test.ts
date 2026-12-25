import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { REPO_ROOT } from "../src/lib/repo.ts";
import {
  computeFernInputHash,
  findCachedFernBinary,
  readPinnedFernVersion,
} from "../src/run-fern-check.ts";

const withTempDir = (run: (dir: string) => void): void => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "peal-fern-check-"));

  try {
    run(dir);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
};

describe("fern:check local cache (packages/utils/src/run-fern-check.ts)", () => {
  it("reads the pinned Fern version from packages/sdk/fern/fern.config.json", () => {
    const version = readPinnedFernVersion(
      path.join(REPO_ROOT, "packages", "sdk", "fern")
    );

    expect(version).toMatch(/^\d+\.\d+\.\d+$/u);
  });

  it("changes input hash on file edit, new file, or version bump", () => {
    withTempDir((rootDir) => {
      const fernDir = path.join(rootDir, "fern");
      mkdirSync(path.join(fernDir, "openapi"), { recursive: true });
      writeFileSync(
        path.join(fernDir, "fern.config.json"),
        '{"organization":"peal","version":"5.258.0"}\n'
      );
      writeFileSync(
        path.join(fernDir, "openapi/openapi.json"),
        '{"openapi":"3.1.0"}\n'
      );

      const baseline = computeFernInputHash(fernDir, "5.258.0");
      expect(computeFernInputHash(fernDir, "5.258.0")).toBe(baseline);

      writeFileSync(
        path.join(fernDir, "openapi/openapi.json"),
        '{"openapi":"3.1.1"}\n'
      );
      expect(computeFernInputHash(fernDir, "5.258.0")).not.toBe(baseline);

      writeFileSync(
        path.join(fernDir, "openapi/openapi.json"),
        '{"openapi":"3.1.0"}\n'
      );
      expect(computeFernInputHash(fernDir, "5.258.1")).not.toBe(baseline);

      writeFileSync(path.join(fernDir, "generators.yml"), "groups: {}\n");
      expect(computeFernInputHash(fernDir, "5.258.0")).not.toBe(baseline);
    });
  });

  it("finds only the cached fern-api binary matching the exact pinned version", () => {
    withTempDir((npxDir) => {
      const writeEntry = (
        hashDir: string,
        manifestBody: string,
        withBin = true
      ): string => {
        const nm = path.join(npxDir, hashDir, "node_modules");
        mkdirSync(path.join(nm, "fern-api"), { recursive: true });
        writeFileSync(path.join(nm, "fern-api", "package.json"), manifestBody);
        const binPath = path.join(nm, ".bin", "fern");

        if (withBin) {
          mkdirSync(path.dirname(binPath), { recursive: true });
          writeFileSync(binPath, "#!/bin/sh\n");
        }

        return binPath;
      };

      writeEntry("bad-json", "{not-json");
      writeEntry("wrong-version", JSON.stringify({ version: "5.200.0" }));
      writeEntry("missing-bin", JSON.stringify({ version: "5.258.0" }), false);

      const matched = writeEntry(
        "exact-match",
        JSON.stringify({ version: "5.258.0" })
      );

      expect(findCachedFernBinary(npxDir, "5.258.0")).toBe(matched);
      expect(findCachedFernBinary(npxDir, "5.999.0")).toBeUndefined();
    });
  });
});
