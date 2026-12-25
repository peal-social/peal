import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { REPO_ROOT } from "../src/lib/repo.ts";
import {
  buildProofFingerprints,
  computeProofClosures,
  parseProveCliArgs,
  planStaleProofs,
  resolveProveWorkers,
} from "../src/run-domain-proofs.ts";

const withTempFixture = (fn: (rootDir: string) => void): void => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "peal-prove-cache-"));

  try {
    fn(dir);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
};

const writeFixtureFile = (
  rootDir: string,
  relPath: string,
  content: string
): void => {
  const fullPath = path.join(rootDir, relPath);
  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf-8");
};

describe("per-file Z3 proof runner (packages/utils/src/run-domain-proofs.ts)", () => {
  it("caps local and CI worker counts and honors PEAL_PROVE_WORKERS", () => {
    expect(resolveProveWorkers(14, {})).toBe(4);
    expect(resolveProveWorkers(9, {})).toBe(3);
    expect(resolveProveWorkers(4, {})).toBe(2);
    expect(resolveProveWorkers(2, { CI: "true" })).toBe(2);
    expect(resolveProveWorkers(8, { CI: "true" })).toBe(4);
    expect(resolveProveWorkers(14, { PEAL_PROVE_WORKERS: "1" })).toBe(1);
    expect(resolveProveWorkers(14, { PEAL_PROVE_WORKERS: "bogus" })).toBe(4);
  });

  it("parses cache flags, worker overrides, and filter bypass flags", () => {
    expect(
      parseProveCliArgs(["--no-cache", "prove/Queue.prove.test.ts"])
    ).toEqual({
      bypassCache: false,
      maxWorkersPassed: false,
      noCache: true,
      passthroughArgs: [],
      targetFiles: ["prove/Queue.prove.test.ts"],
    });

    expect(parseProveCliArgs(["--maxWorkers=2", "-t", "Queue"])).toEqual({
      bypassCache: true,
      maxWorkersPassed: true,
      noCache: false,
      passthroughArgs: ["--maxWorkers=2", "-t"],
      targetFiles: ["Queue"],
    });
  });

  it("resolves all 15 real prove files without fallback and scopes TargetOptions.ts accurately", () => {
    const closures = computeProofClosures(REPO_ROOT);

    expect(closures).toHaveLength(15);

    for (const closure of closures) {
      expect(closure.fallbackFull).toBe(false);
      expect(closure.dependencies.length).toBeGreaterThanOrEqual(2);
    }

    const byFile = new Map(closures.map((item) => [item.proofFile, item]));
    const postDeps = byFile.get("packages/domain/prove/Post.prove.test.ts");

    const adAccountDeps = byFile.get(
      "packages/domain/prove/AdAccount.prove.test.ts"
    );

    const approveDeps = byFile.get(
      "packages/domain/prove/ApproveAdChangeDecision.prove.test.ts"
    );

    expect(postDeps?.dependencies).toContain(
      "packages/shared/src/TargetOptions.ts"
    );
    expect(adAccountDeps?.dependencies).not.toContain(
      "packages/shared/src/TargetOptions.ts"
    );
    expect(approveDeps?.dependencies).not.toContain(
      "packages/shared/src/TargetOptions.ts"
    );
  });

  it("invalidates only affected proofs when a shared leaf changes and fails closed on dynamic imports", () => {
    withTempFixture((rootDir) => {
      writeFixtureFile(
        rootDir,
        "packages/shared/package.json",
        JSON.stringify({ exports: { "./*": "./src/*.ts" } })
      );
      writeFixtureFile(
        rootDir,
        "packages/domain/package.json",
        JSON.stringify({ exports: { "./*": "./src/*.ts" } })
      );
      writeFixtureFile(
        rootDir,
        "packages/shared/src/TargetOptions.ts",
        "export const v = 1;\n"
      );
      writeFixtureFile(
        rootDir,
        "packages/domain/src/Post.aggregate.ts",
        'import { v } from "@peal/shared/TargetOptions";\nexport const p = v;\n'
      );
      writeFixtureFile(
        rootDir,
        "packages/domain/src/Account.aggregate.ts",
        "export const a = 1;\n"
      );
      writeFixtureFile(
        rootDir,
        "packages/domain/prove/Post.prove.test.ts",
        'import { p } from "../src/Post.aggregate.ts";\nconst at = (f: string) => f;\nvoid at("src/Post.aggregate.ts");\nvoid p;\n'
      );
      writeFixtureFile(
        rootDir,
        "packages/domain/prove/Account.prove.test.ts",
        'import { a } from "../src/Account.aggregate.ts";\nconst at = (f: string) => f;\nvoid at("src/Account.aggregate.ts");\nvoid a;\n'
      );

      const first = buildProofFingerprints(rootDir, "v26.0.0");

      writeFixtureFile(
        rootDir,
        "packages/shared/src/TargetOptions.ts",
        "export const v = 2;\n"
      );

      const second = buildProofFingerprints(rootDir, "v26.0.0");

      const plan = planStaleProofs({
        bypassCache: false,
        cached: {
          files: first.fingerprints,
          globalHash: first.globalHash,
          schemaVersion: 1,
        },
        closures: second.closures,
        fingerprints: second.fingerprints,
        globalHash: second.globalHash,
        targetFiles: [],
      });

      expect(plan.bypassCache).toBe(false);
      expect(plan.runFiles).toEqual([
        "packages/domain/prove/Post.prove.test.ts",
      ]);
      expect(plan.skippedFiles).toEqual([
        "packages/domain/prove/Account.prove.test.ts",
      ]);

      writeFixtureFile(
        rootDir,
        "packages/domain/src/Account.aggregate.ts",
        "export const load = async (x: string) => import(x);\n"
      );

      const dynamicResult = buildProofFingerprints(rootDir, "v26.0.0");

      const dynamicPlan = planStaleProofs({
        bypassCache: false,
        cached: {
          files: second.fingerprints,
          globalHash: second.globalHash,
          schemaVersion: 1,
        },
        closures: dynamicResult.closures,
        fingerprints: dynamicResult.fingerprints,
        globalHash: dynamicResult.globalHash,
        targetFiles: [],
      });

      expect(dynamicPlan.bypassCache).toBe(true);
    });
  });
});
