import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  buildPackageImportGraph,
  computeImportClosure,
  extractModuleSpecifiers,
  findDependentTests,
} from "../src/lib/import-graph.ts";
import { REPO_ROOT } from "../src/lib/repo.ts";

const withTempRepo = <A>(use: (rootDir: string) => A): A => {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), "peal-import-graph-"));

  try {
    return use(rootDir);
  } finally {
    rmSync(rootDir, { force: true, recursive: true });
  }
};

const writeRepoFile = (
  rootDir: string,
  relPath: string,
  content: string
): void => {
  const fullPath = path.join(rootDir, relPath);
  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf-8");
};

describe("static TypeScript import graph (packages/utils/src/lib/import-graph.ts)", () => {
  it("extracts runtime imports/re-exports while skipping type-only imports and flagging dynamic imports", () => {
    const clean = extractModuleSpecifiers(
      "sample.ts",
      [
        'import type { Foo } from "./types.ts";',
        'import { type Bar, baz } from "./runtime.ts";',
        'export { qux } from "./reexport.ts";',
        'export type { OnlyType } from "./type-reexport.ts";',
        'import "./side-effect.ts";',
      ].join("\n")
    );

    expect(clean.hasDynamicImport).toBe(false);
    expect(clean.specifiers.toSorted()).toEqual([
      "./reexport.ts",
      "./runtime.ts",
      "./side-effect.ts",
    ]);

    const dynamic = extractModuleSpecifiers(
      "dyn.ts",
      'export const load = (name: string) => import("./plugins/" + name + ".ts");'
    );

    expect(dynamic.hasDynamicImport).toBe(true);
  });

  it("ranks transitive dependent tests by shortest hop count then file size", () => {
    withTempRepo((rootDir) => {
      writeRepoFile(
        rootDir,
        "packages/demo/src/core.ts",
        "export const x = 1;"
      );
      writeRepoFile(
        rootDir,
        "packages/demo/src/mid.ts",
        'export { x } from "./core.ts";'
      );
      writeRepoFile(
        rootDir,
        "packages/demo/test/direct-large.test.ts",
        `import { x } from "../src/core.ts";\n// ${"a".repeat(200)}\nconsole.log(x);`
      );
      writeRepoFile(
        rootDir,
        "packages/demo/test/direct-small.test.ts",
        'import { x } from "../src/core.ts"; console.log(x);'
      );
      writeRepoFile(
        rootDir,
        "packages/demo/test/transitive.test.ts",
        'import { x } from "../src/mid.ts"; console.log(x);'
      );
      writeRepoFile(
        rootDir,
        "packages/demo/test/unrelated.test.ts",
        "export const unrelated = true;"
      );

      const graph = buildPackageImportGraph(rootDir, "demo");
      const result = findDependentTests(graph, ["packages/demo/src/core.ts"]);

      expect(result.unresolved).toBe(false);
      expect(result.exactTests.map((entry) => entry.file)).toEqual([
        "packages/demo/test/direct-small.test.ts",
        "packages/demo/test/direct-large.test.ts",
        "packages/demo/test/transitive.test.ts",
      ]);
      expect(result.exactTests.map((entry) => entry.hops)).toEqual([1, 1, 2]);
    });
  });

  it("computes forward transitive closure across workspace packages and flags dynamic imports", () => {
    withTempRepo((rootDir) => {
      writeRepoFile(
        rootDir,
        "packages/shared/src/math.ts",
        "export const add = (a: number, b: number) => a + b;"
      );
      writeRepoFile(
        rootDir,
        "packages/domain/src/model.ts",
        'import { add } from "@peal/shared/math"; export const v = add(1, 2);'
      );
      writeRepoFile(
        rootDir,
        "packages/domain/test/model.test.ts",
        'import { v } from "../src/model.ts"; console.log(v);'
      );

      const graph = buildPackageImportGraph(rootDir, "domain", {
        includeCrossPackageDirs: ["shared"],
      });

      const closure = computeImportClosure(graph, [
        "packages/domain/test/model.test.ts",
      ]);

      expect(closure.unresolved).toBe(false);
      expect(closure.files).toEqual([
        "packages/domain/src/model.ts",
        "packages/domain/test/model.test.ts",
        "packages/shared/src/math.ts",
      ]);
    });
  });

  it("discovers transitive server tests for DomainSync in the real workspace", () => {
    const graph = buildPackageImportGraph(REPO_ROOT, "server");

    const result = findDependentTests(graph, [
      "packages/server/src/http/DomainSync.ts",
    ]);

    expect(
      result.exactTests.some((entry) =>
        entry.file.endsWith("packages/server/test/domain-sync.test.ts")
      )
    ).toBe(true);
    expect(result.exactTests.length).toBeGreaterThan(0);
    expect(result.exactTests.length).toBeLessThan(graph.testFiles.length);
  });
});
