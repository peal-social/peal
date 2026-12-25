import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { selectTearModels } from "../src/run-tear.ts";

const withTempRepo = (run: (rootDir: string) => void): void => {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), "peal-run-tear-"));

  try {
    run(rootDir);
  } finally {
    rmSync(rootDir, { force: true, recursive: true });
  }
};

describe("scoped Tear model selector (packages/utils/src/run-tear.ts)", () => {
  it("skips all Tear models for unrelated server HTTP/MCP files", () => {
    const selection = selectTearModels({
      files: ["packages/server/src/mcp/PealMcpServer.ts"],
    });

    expect(selection.fallbackReason).toBeUndefined();
    expect(selection.allModels.length).toBeGreaterThanOrEqual(9);
    expect(selection.affectedModels).toStrictEqual([]);
  });

  it("narrows ErasureWorker edits to a subset containing ErasureWorker.tear.ts", () => {
    const selection = selectTearModels({
      files: ["packages/server/src/workers/ErasureWorker.ts"],
    });

    expect(selection.fallbackReason).toBeUndefined();
    expect(selection.affectedModels).toContain(
      "packages/server/test/ErasureWorker.tear.ts"
    );
    expect(selection.affectedModels.length).toBeLessThan(
      selection.allModels.length
    );
  });

  it("includes OperationalStore.tear.ts when OperationalStore changes", () => {
    const selection = selectTearModels({
      files: ["packages/server/src/db/OperationalStore.ts"],
    });

    expect(selection.affectedModels).toContain(
      "packages/server/test/OperationalStore.tear.ts"
    );
  });

  it("selects a model directly when the .tear.ts file itself changes", () => {
    const selection = selectTearModels({
      files: ["packages/server/test/WorkerSupervisor.tear.ts"],
    });

    expect(selection.affectedModels).toStrictEqual([
      "packages/server/test/WorkerSupervisor.tear.ts",
    ]);
  });

  it("fails closed to all models when package manifests, patches, or tsconfigs change", () => {
    for (const file of [
      "packages/server/package.json",
      "packages/server/patches/@alchemy.run%2Fdomain@2.0.0-beta.88.patch",
      "packages/domain/tsconfig.json",
      "bunfig.toml",
    ]) {
      const selection = selectTearModels({ files: [file] });

      expect(
        selection.fallbackReason,
        `expected fallback for ${file}`
      ).toBeDefined();
      expect(selection.affectedModels).toStrictEqual(selection.allModels);
    }
  });

  it("fails closed when a model imports an unknown @peal/* workspace package", () => {
    withTempRepo((rootDir) => {
      mkdirSync(path.join(rootDir, "packages/server/src"), { recursive: true });
      mkdirSync(path.join(rootDir, "packages/server/test"), {
        recursive: true,
      });

      writeFileSync(
        path.join(rootDir, "packages/server/package.json"),
        JSON.stringify({
          exports: { ".": "./src/index.ts", "./*": "./src/*.ts" },
          name: "@peal/server",
        })
      );
      writeFileSync(
        path.join(rootDir, "packages/server/test/UnknownPkg.tear.ts"),
        `import { x } from "@peal/unmodeled";\nexport const run = x;\n`
      );

      const selection = selectTearModels({
        files: ["packages/server/src/unrelated.ts"],
        rootDir,
      });

      expect(selection.affectedModels).toStrictEqual([
        "packages/server/test/UnknownPkg.tear.ts",
      ]);
    });
  });

  it("fails closed when a model transitively hits a dynamic import()", () => {
    withTempRepo((rootDir) => {
      mkdirSync(path.join(rootDir, "packages/server/src"), { recursive: true });
      mkdirSync(path.join(rootDir, "packages/server/test"), {
        recursive: true,
      });

      writeFileSync(
        path.join(rootDir, "packages/server/package.json"),
        JSON.stringify({
          exports: { ".": "./src/index.ts", "./*": "./src/*.ts" },
          name: "@peal/server",
        })
      );
      writeFileSync(
        path.join(rootDir, "packages/server/src/dyn.ts"),
        `export const load = async () => await import("./other.ts");\n`
      );
      writeFileSync(
        path.join(rootDir, "packages/server/src/other.ts"),
        `export const value = 1;\n`
      );
      writeFileSync(
        path.join(rootDir, "packages/server/src/clean.ts"),
        `export const clean = 2;\n`
      );
      writeFileSync(
        path.join(rootDir, "packages/server/test/Dyn.tear.ts"),
        `import { load } from "../src/dyn.ts";\nexport const run = load;\n`
      );
      writeFileSync(
        path.join(rootDir, "packages/server/test/Clean.tear.ts"),
        `import { clean } from "../src/clean.ts";\nexport const run = clean;\n`
      );

      const selection = selectTearModels({
        files: ["packages/server/src/unrelated.ts"],
        rootDir,
      });

      expect(selection.affectedModels).toStrictEqual([
        "packages/server/test/Dyn.tear.ts",
      ]);
    });
  });

  it("fails closed to all models when a workspace package uses conditional exports", () => {
    withTempRepo((rootDir) => {
      mkdirSync(path.join(rootDir, "packages/shared/src"), { recursive: true });
      mkdirSync(path.join(rootDir, "packages/server/src"), { recursive: true });
      mkdirSync(path.join(rootDir, "packages/server/test"), {
        recursive: true,
      });

      writeFileSync(
        path.join(rootDir, "packages/shared/package.json"),
        JSON.stringify({
          exports: { ".": { import: "./src/index.ts" } },
          name: "@peal/shared",
        })
      );
      writeFileSync(
        path.join(rootDir, "packages/server/package.json"),
        JSON.stringify({
          exports: { ".": "./src/index.ts" },
          name: "@peal/server",
        })
      );
      writeFileSync(
        path.join(rootDir, "packages/server/test/ModelA.tear.ts"),
        `export const a = 1;\n`
      );
      writeFileSync(
        path.join(rootDir, "packages/server/test/ModelB.tear.ts"),
        `export const b = 2;\n`
      );

      const selection = selectTearModels({
        files: ["packages/server/src/unrelated.ts"],
        rootDir,
      });

      expect(selection.fallbackReason).toBeDefined();
      expect(selection.affectedModels).toStrictEqual([
        "packages/server/test/ModelA.tear.ts",
        "packages/server/test/ModelB.tear.ts",
      ]);
    });
  });
});
