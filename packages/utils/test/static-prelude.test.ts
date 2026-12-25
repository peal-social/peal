import { describe, expect, it } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { computeAstroSyncHash } from "../src/ensure-astro-sync.ts";
import { REPO_ROOT } from "../src/lib/repo.ts";
import { computePatchFingerprint } from "../src/patch-typescript.ts";
import { computeVerifyPlan } from "../src/verify.ts";
import type { WorkspaceNode } from "../src/verify.ts";

const withTempDir = (run: (dir: string) => void): void => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "peal-static-prelude-"));

  try {
    run(dir);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
};

const writePatchFixture = (rootDir: string): string => {
  const exe = process.platform === "win32" ? ".exe" : "";

  const write = (rel: string, body: string): string => {
    const full = path.join(rootDir, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, body);

    return full;
  };

  write(
    "node_modules/@effect/tsgo/package.json",
    JSON.stringify({ version: "0.78.3" })
  );
  write("node_modules/@effect/tsgo/dist/effect-tsgo.cjs", "patcher");
  write(
    "node_modules/typescript/package.json",
    JSON.stringify({
      optionalDependencies: { "@typescript/typescript-test": "7.1.2" },
      version: "7.1.2",
    })
  );
  write(
    "node_modules/@typescript/typescript-test/package.json",
    JSON.stringify({ version: "7.1.2" })
  );

  const tscBin = write(
    `node_modules/@typescript/typescript-test/lib/tsc${exe}`,
    "patched-tsc"
  );

  write(
    `node_modules/@typescript/typescript-test/lib/tsc${exe}.original`,
    "orig-tsc"
  );

  write(
    "node_modules/tsrs/package.json",
    JSON.stringify({
      optionalDependencies: { "@tsrs/test": "7.1.0" },
      version: "7.1.0",
    })
  );
  write(
    "node_modules/@tsrs/test/package.json",
    JSON.stringify({ version: "7.1.0" })
  );
  write(`node_modules/@tsrs/test/tsrs${exe}`, "patched-tsrs");
  write(`node_modules/@tsrs/test/tsrs${exe}.original`, "orig-tsrs");

  write(
    "node_modules/oxlint-tsgolint/package.json",
    JSON.stringify({
      optionalDependencies: { "@oxlint-tsgolint/test": "7.1.0" },
      version: "7.1.0",
    })
  );
  write(
    "node_modules/@oxlint-tsgolint/test/package.json",
    JSON.stringify({ version: "7.1.0" })
  );
  write(
    `node_modules/@oxlint-tsgolint/test/tsgolint${exe}`,
    "patched-tsgolint"
  );
  write(
    `node_modules/@oxlint-tsgolint/test/tsgolint${exe}.original`,
    "orig-tsgolint"
  );

  write(
    "node_modules/oxlint/package.json",
    JSON.stringify({
      optionalDependencies: { "@oxlint/binding-test": "1.98.0" },
      version: "1.98.0",
    })
  );
  write(
    "node_modules/@oxlint/binding-test/package.json",
    JSON.stringify({ version: "1.98.0" })
  );
  write("node_modules/@oxlint/binding-test/oxlint.test.node", "patched-node");
  write(
    "node_modules/@oxlint/binding-test/oxlint.test.node.original",
    "orig-node"
  );
  write("node_modules/oxlint/dist/index.d.ts", "patched-dts");
  write("node_modules/oxlint/dist/index.d.ts.original", "orig-dts");

  return tscBin;
};

const writeSiteFixture = (rootDir: string, docBody: string): void => {
  mkdirSync(path.join(rootDir, "packages/site/src/content/docs"), {
    recursive: true,
  });
  writeFileSync(
    path.join(rootDir, "packages/site/package.json"),
    JSON.stringify({ name: "@peal/site" })
  );
  writeFileSync(
    path.join(rootDir, "packages/site/astro.config.mjs"),
    "export default {};\n"
  );
  writeFileSync(
    path.join(rootDir, "packages/site/src/content.config.ts"),
    "export const collections = {};\n"
  );
  writeFileSync(
    path.join(rootDir, "packages/site/src/content/authors.json"),
    "[]\n"
  );
  writeFileSync(
    path.join(rootDir, "packages/site/src/content/docs/intro.mdx"),
    `---\ntitle: Intro\n---\n${docBody}\n`
  );
};

describe("static prelude fingerprinting", () => {
  it("tracks the 5 real patched binaries and fails closed when an .original sentinel is missing", () => {
    expect(computePatchFingerprint(REPO_ROOT)).toBeDefined();

    withTempDir((rootDir) => {
      const tscBin = writePatchFixture(rootDir);
      const before = computePatchFingerprint(rootDir);

      expect(before).toBeDefined();
      expect(computePatchFingerprint(rootDir)).toBe(before);

      const later = new Date(Date.now() + 10_000);
      utimesSync(tscBin, later, later);
      expect(computePatchFingerprint(rootDir)).not.toBe(before);

      rmSync(`${tscBin}.original`);
      expect(computePatchFingerprint(rootDir)).toBeUndefined();
    });
  });

  it("hashes Astro config and content frontmatter while ignoring MDX body-only edits", () => {
    withTempDir((rootDir) => {
      writeSiteFixture(rootDir, "First body text");
      const baseline = computeAstroSyncHash(rootDir);

      writeSiteFixture(rootDir, "Updated body text only");
      expect(computeAstroSyncHash(rootDir)).toBe(baseline);

      writeFileSync(
        path.join(rootDir, "packages/site/src/content/docs/intro.mdx"),
        "---\ntitle: Renamed Intro\n---\nUpdated body text only\n"
      );
      expect(computeAstroSyncHash(rootDir)).not.toBe(baseline);

      writeSiteFixture(rootDir, "First body text");
      writeFileSync(
        path.join(rootDir, "packages/site/src/content.config.ts"),
        "export const collections = { docs: {} };\n"
      );
      expect(computeAstroSyncHash(rootDir)).not.toBe(baseline);
    });
  });

  it("marks verify Phase 1 check and typecheck with PEAL_SKIP_STATIC_PRELUDE=1", () => {
    const graph: readonly WorkspaceNode[] = [
      {
        dir: "shared",
        hasTestScript: true,
        name: "@peal/shared",
        workspaceDeps: [],
      },
    ];

    const plan = computeVerifyPlan(graph, {
      baseRef: "origin/main",
      files: ["packages/shared/src/index.ts"],
    });

    const checkStep = plan.steps.find((step) => step.id === "check");
    const typecheckStep = plan.steps.find((step) => step.id === "typecheck");

    expect(checkStep?.env?.["PEAL_SKIP_STATIC_PRELUDE"]).toBe("1");
    expect(typecheckStep?.env?.["PEAL_SKIP_STATIC_PRELUDE"]).toBe("1");
  });
});
