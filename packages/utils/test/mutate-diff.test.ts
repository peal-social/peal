import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { REPO_ROOT } from "../src/lib/repo.ts";
import type { MutantOutcome, MutantStatus } from "../src/mutate-diff.ts";
import {
  applyMutant,
  computeMutantCacheKey,
  computePackageContentHash,
  generateMutantsForFile,
  isEligibleMutationFile,
  mergeShardReports,
  mutantsOfShard,
  parseShard,
  parseUnifiedDiffLines,
  planShards,
  readMutantCache,
  resolveTestPlanForFile,
  runMutants,
  summarizeMutations,
  writeMutantCache,
} from "../src/mutate-diff.ts";

const outcome = (status: MutantStatus): MutantOutcome => ({
  durationMs: 100,
  mutant: {
    afterSnippet: "a !== b",
    beforeSnippet: "a === b",
    end: 10,
    file: "a.ts",
    id: "m1",
    line: 1,
    operator: "binary-equality",
    replacement: "!==",
    start: 7,
  },
  phase: 1,
  status,
});

const outcomeAt = (line: number, status: MutantStatus): MutantOutcome => {
  const base = outcome(status);

  return {
    ...base,
    mutant: { ...base.mutant, id: `mutant-${String(line)}` },
  };
};

describe("diff-scoped AST mutation gate (packages/utils/src/mutate-diff.ts)", () => {
  it("parses unified diff hunk headers into exact changed post-image line sets", () => {
    const diff = [
      "diff --git a/packages/server/src/http/DomainSync.ts b/packages/server/src/http/DomainSync.ts",
      "index 1111111..2222222 100644",
      "--- a/packages/server/src/http/DomainSync.ts",
      "+++ b/packages/server/src/http/DomainSync.ts",
      "@@ -10,0 +11,3 @@",
      "+line11",
      "+line12",
      "+line13",
      "@@ -40,2 +43 @@",
      "-old",
      "+line43",
      "@@ -80,4 +82,0 @@",
      "-deletedOnly",
    ].join("\n");

    const parsed = parseUnifiedDiffLines(diff);
    const lines = parsed.get("packages/server/src/http/DomainSync.ts");

    expect([...(lines ?? [])]).toEqual([11, 12, 13, 43]);
  });

  it("selects high-risk guard files by default and excludes test/type files", () => {
    expect(
      isEligibleMutationFile(
        "packages/domain/src/shared/Authorization.ts",
        false
      )
    ).toBe(true);
    expect(
      isEligibleMutationFile("packages/server/src/http/DomainSync.ts", false)
    ).toBe(true);
    expect(
      isEligibleMutationFile(
        "packages/server/src/workers/PostDispatchWorker.ts",
        false
      )
    ).toBe(true);
    expect(
      isEligibleMutationFile("packages/server/test/domain-sync.test.ts", false)
    ).toBe(false);
    expect(isEligibleMutationFile("packages/app/src/App.ts", false)).toBe(
      false
    );
    expect(isEligibleMutationFile("packages/app/src/App.ts", true)).toBe(true);
  });

  it("generates accurate AST mutants on changed lines and skips diagnostic-only branches", () => {
    const source = [
      "// em-dash — UTF-8 offset safety",
      "export const canApprove = (role: string, spend: number, cap: number): boolean => {",
      "  if (role !== 'owner' || spend > cap) {",
      "    return false;",
      "  }",
      "  if (spend === 0) {",
      "    console.log('noop');",
      "  }",
      "  return true;",
      "};",
    ].join("\n");

    const changedLines = new Set([3, 4, 6, 9]);
    const mutants = generateMutantsForFile("guard.ts", source, changedLines);
    const operators = mutants.map((m) => m.operator);

    expect(operators).toContain("binary-equality");
    expect(operators).toContain("binary-relational");
    expect(operators).toContain("logical-operator");
    expect(operators).toContain("if-test-false");
    expect(operators).toContain("if-test-true");
    expect(operators).toContain("return-boolean");

    // Line 6 is a pure console.log branch so no if-test mutant should be emitted for line 6
    const line6IfMutants = mutants.filter(
      (m) =>
        m.line === 6 &&
        (m.operator === "if-test-false" || m.operator === "if-test-true")
    );

    expect(line6IfMutants).toEqual([]);

    // Applying every mutant produces valid replacement text at exact UTF-16 spans
    const eqMutant = mutants.find((m) => m.operator === "binary-equality");

    expect(eqMutant).toBeDefined();

    if (eqMutant !== undefined) {
      const mutated = applyMutant(source, eqMutant);

      expect(mutated).toContain("role === 'owner'");
      expect(mutated).not.toContain("role !== 'owner'");
    }
  });

  it("resolves fast-kill matched test file and full package fallback for DomainSync", () => {
    const plan = resolveTestPlanForFile(
      REPO_ROOT,
      "packages/server/src/http/DomainSync.ts"
    );

    expect(plan).toBeDefined();
    expect(plan?.packageDir).toBe("server");
    expect(
      plan?.fastCmd?.some((arg) => arg.endsWith("domain-sync.test.ts"))
    ).toBe(true);
  });

  it("computes mutation score and respects minScore and failOnSurvived thresholds", () => {
    const summary = summarizeMutations(
      [
        outcome("killed"),
        outcome("killed"),
        outcome("killed"),
        outcome("survived"),
      ],
      80,
      false
    );

    expect(summary.score).toBe(75);
    expect(summary.passed).toBe(false);

    const lenient = summarizeMutations(summary.outcomes, 75, false);

    expect(lenient.passed).toBe(true);

    const strict = summarizeMutations(summary.outcomes, 75, true);

    expect(strict.passed).toBe(false);
  });

  it("scores only the mutants that the tests decided, so a timeout is no kill", () => {
    const outcomes = [
      outcome("killed"),
      outcome("survived"),
      outcome("undecided"),
      outcome("undecided"),
    ];

    expect(summarizeMutations(outcomes, 60, false)).toMatchObject({
      killed: 1,
      passed: false,
      score: 50,
      survived: 1,
      total: 4,
      undecided: 2,
    });
    expect(summarizeMutations(outcomes, 50, false).passed).toBe(true);
  });

  it("fails when mutants ran and none was decided, whatever the threshold", () => {
    for (const minScore of [0, 80]) {
      for (const failOnSurvived of [false, true]) {
        expect(
          summarizeMutations([outcome("undecided")], minScore, failOnSurvived)
        ).toMatchObject({ passed: false, score: 0 });

        expect(summarizeMutations([], minScore, failOnSurvived).passed).toBe(
          true
        );
      }
    }
  });

  it("deals every mutant to exactly one shard", () => {
    for (const total of [1, 4, 5, 39, 40, 200]) {
      const mutants = Array.from({ length: total }, (_, position) => position);
      const shards = planShards(total);

      const dealt = shards.flatMap((shard) => [
        ...mutantsOfShard(mutants, parseShard(shard)),
      ]);

      expect(new Set(dealt)).toEqual(new Set(mutants));
      expect(dealt).toHaveLength(total);
    }

    expect(planShards(0)).toEqual([]);
    expect(planShards(5)).toEqual(["1/2", "2/2"]);
    expect(planShards(200)).toHaveLength(10);
  });

  it("refuses a shard that doesn't exist", () => {
    expect(parseShard("2/3")).toEqual({ count: 3, index: 2 });

    for (const raw of ["0/3", "4/3", "3", "a/b", "1/0"]) {
      expect(() => parseShard(raw)).toThrow("Invalid --shard");
    }
  });

  it("scores the shards together, and only when none is missing", () => {
    const reports = [
      {
        outcomes: [outcomeAt(1, "killed"), outcomeAt(3, "survived")],
        shard: "1/2",
        total: 3,
      },
      { outcomes: [outcomeAt(2, "killed")], shard: "2/2", total: 3 },
    ];

    const shards = ["1/2", "2/2"];
    const merged = mergeShardReports(reports, shards);

    expect(summarizeMutations(merged, 80, false)).toMatchObject({
      killed: 2,
      passed: false,
      total: 3,
    });
    expect(() => mergeShardReports(reports.slice(0, 1), shards)).toThrow(
      "No report from shard 2/2"
    );
    expect(() =>
      mergeShardReports(
        reports.map((report) => ({ ...report, total: 4 })),
        shards
      )
    ).toThrow("same list of mutants");
  });

  it("skips the full package baseline when Phase 1 kills every mutant and caches decided results", async () => {
    const rootDir = mkdtempSync(path.join(os.tmpdir(), "peal-mutate-test-"));

    try {
      mkdirSync(path.join(rootDir, "packages/demo/src"), { recursive: true });
      mkdirSync(path.join(rootDir, "packages/demo/test"), { recursive: true });

      const srcFile = path.join(rootDir, "packages/demo/src/guard.ts");

      writeFileSync(
        srcFile,
        "export const isAllowed = (ok: boolean): boolean => (ok === true ? true : false);\n",
        "utf-8"
      );
      writeFileSync(
        path.join(rootDir, "packages/demo/test/guard.test.ts"),
        'import { isAllowed } from "../src/guard.ts"; export const check = isAllowed(true);\n',
        "utf-8"
      );
      writeFileSync(
        path.join(rootDir, "packages/demo/test/other.test.ts"),
        "export const other = true;\n",
        "utf-8"
      );

      const mutants = generateMutantsForFile(
        "packages/demo/src/guard.ts",
        "export const isAllowed = (ok: boolean): boolean => (ok === true ? true : false);\n"
      );

      const single = mutants.slice(0, 1);
      const calls: string[] = [];
      const cachePath = path.join(rootDir, "cache.json");

      const first = await runMutants({
        cachePath,
        concurrency: 2,
        mutants: single,
        rootDir,
        runCmd: async (_cwd, cmd, _timeout, env) => {
          await Promise.resolve();
          calls.push(
            `${env === undefined ? "baseline" : "mutant"}:${cmd.at(-1) ?? ""}`
          );

          return env === undefined ? "passed" : "failed";
        },
        timeoutMs: undefined,
      });

      expect(first[0]).toMatchObject({ phase: 1, status: "killed" });
      expect(calls.some((call) => call.endsWith("guard.test.ts"))).toBe(true);
      expect(calls.some((call) => call.endsWith("/test"))).toBe(false);

      // Second run hits the content-addressed cache without spawning any command.
      const cachedCalls: string[] = [];

      const second = await runMutants({
        cachePath,
        concurrency: 2,
        mutants: single,
        rootDir,
        runCmd: async (_cwd, cmd) => {
          await Promise.resolve();
          cachedCalls.push(cmd.at(-1) ?? "");

          return "passed";
        },
        timeoutMs: undefined,
      });

      expect(second[0]).toMatchObject({ phase: 1, status: "killed" });
      expect(cachedCalls).toEqual([]);

      // Editing any file under packages/demo/test invalidates the package hash.
      const hashBefore = computePackageContentHash(rootDir, "demo");
      const [firstMutant] = single;

      expect(firstMutant).toBeDefined();

      if (firstMutant !== undefined) {
        const keyBefore = computeMutantCacheKey({
          bunVersion: "1.4.5",
          mutant: firstMutant,
          mutatedSource: "mutated",
          packageHash: hashBefore,
        });

        writeFileSync(
          path.join(rootDir, "packages/demo/test/other.test.ts"),
          "export const other = false;\n",
          "utf-8"
        );
        const hashAfter = computePackageContentHash(rootDir, "demo");

        const keyAfter = computeMutantCacheKey({
          bunVersion: "1.4.5",
          mutant: firstMutant,
          mutatedSource: "mutated",
          packageHash: hashAfter,
        });

        expect(keyAfter).not.toBe(keyBefore);
      }

      writeMutantCache(cachePath, { entries: {}, order: [] });
      expect(readMutantCache(cachePath)).toEqual({ entries: {}, order: [] });
    } finally {
      rmSync(rootDir, { force: true, recursive: true });
    }
  });

  it("invalidates computePackageContentHash when an upstream workspace dependency changes", () => {
    const rootDir = mkdtempSync(path.join(os.tmpdir(), "peal-mutate-deps-"));

    try {
      mkdirSync(path.join(rootDir, "packages/shared/src"), { recursive: true });
      mkdirSync(path.join(rootDir, "packages/server/src"), { recursive: true });
      mkdirSync(path.join(rootDir, "packages/server/test"), {
        recursive: true,
      });

      writeFileSync(
        path.join(rootDir, "packages/shared/package.json"),
        JSON.stringify({ name: "@peal/shared" }),
        "utf-8"
      );
      writeFileSync(
        path.join(rootDir, "packages/shared/src/rule.ts"),
        "export const limit = 10;\n",
        "utf-8"
      );
      writeFileSync(
        path.join(rootDir, "packages/server/package.json"),
        JSON.stringify({
          dependencies: { "@peal/shared": "workspace:*" },
          name: "@peal/server",
        }),
        "utf-8"
      );
      writeFileSync(
        path.join(rootDir, "packages/server/src/handler.ts"),
        "export const ok = true;\n",
        "utf-8"
      );

      const before = computePackageContentHash(rootDir, "server");

      writeFileSync(
        path.join(rootDir, "packages/shared/src/rule.ts"),
        "export const limit = 20;\n",
        "utf-8"
      );

      const after = computePackageContentHash(rootDir, "server");

      expect(after).not.toBe(before);
    } finally {
      rmSync(rootDir, { force: true, recursive: true });
    }
  });
});
