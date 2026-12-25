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
  it("changes patch fingerprint when a tracked artifact size or mtime changes", () => {
    withTempDir((rootDir) => {
      const target = path.join(rootDir, "node_modules/typescript/package.json");
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, JSON.stringify({ version: "7.1.2" }));

      const before = computePatchFingerprint(rootDir);
      expect(computePatchFingerprint(rootDir)).toBe(before);

      const later = new Date(Date.now() + 10_000);
      utimesSync(target, later, later);
      expect(computePatchFingerprint(rootDir)).not.toBe(before);

      writeFileSync(target, JSON.stringify({ version: "7.1.3" }));
      expect(computePatchFingerprint(rootDir)).not.toBe(before);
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
