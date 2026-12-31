import { describe, expect, it } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { runGit } from "../src/lib/git.ts";
import { REPO_ROOT } from "../src/lib/repo.ts";
import type { MutantOutcome, MutantStatus } from "../src/mutate-diff.ts";
import {
  applyMutant,
  collectChangedLinesByFile,
  collectTransitiveTestFiles,
  createImportGraphCache,
  generateMutantsForFile,
  isEligibleMutationFile,
  mergeShardReports,
  mutantsOfShard,
  parseShard,
  parseUnifiedDiffLines,
  planShards,
  resolveTestPlanForFile,
  summarizeMutations,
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
  const serverGraphCache = createImportGraphCache();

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
      "packages/server/src/http/DomainSync.ts",
      serverGraphCache
    );

    expect(plan).toBeDefined();
    expect(plan?.packageDir).toBe("server");
    expect(
      plan?.fastCmd?.some((arg) => arg.endsWith("domain-sync.test.ts"))
    ).toBe(true);
  }, 15_000);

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

  it("narrows Phase 2 tests by static transitive import graph without duplicating Phase 1 files", () => {
    const reach = collectTransitiveTestFiles(
      REPO_ROOT,
      "packages/server/src/workers/MetricsSyncWorker.ts",
      serverGraphCache
    );

    expect(reach).toBeDefined();
    expect(reach?.hasDynamicImport).toBe(false);
    expect(reach?.transitive.length).toBeGreaterThan(0);
    expect(reach?.transitive.length).toBeLessThan(60);

    const plan = resolveTestPlanForFile(
      REPO_ROOT,
      "packages/server/src/workers/MetricsSyncWorker.ts",
      serverGraphCache
    );

    expect(plan?.fastCmd).toBeDefined();
    expect(plan?.fullCmd.some((arg) => arg.endsWith("/test"))).toBe(false);

    const fastFiles = new Set(
      (plan?.fastCmd ?? []).filter((arg) => arg.endsWith(".test.ts"))
    );

    const phase2Files = (plan?.fullCmd ?? []).filter((arg) =>
      arg.endsWith(".test.ts")
    );

    for (const file of phase2Files) {
      expect(fastFiles.has(file)).toBe(false);
    }
  }, 15_000);

  it("falls back fail-closed to full testDir when a non-literal dynamic import exists", () => {
    const tempRoot = mkdtempSync(path.join(os.tmpdir(), "peal-mutate-graph-"));

    try {
      const srcDir = path.join(tempRoot, "packages/sample/src");
      const testDir = path.join(tempRoot, "packages/sample/test");
      mkdirSync(srcDir, { recursive: true });
      mkdirSync(testDir, { recursive: true });
      writeFileSync(path.join(srcDir, "target.ts"), "export const x = 1;\n");
      writeFileSync(
        path.join(srcDir, "loader.ts"),
        "export const load = (p: string) => import(p);\n"
      );
      writeFileSync(
        path.join(testDir, "target.test.ts"),
        'import { x } from "../src/target.ts"; export const y = x;\n'
      );
      writeFileSync(
        path.join(testDir, "other.test.ts"),
        "export const ok = true;\n"
      );

      const plan = resolveTestPlanForFile(
        tempRoot,
        "packages/sample/src/target.ts"
      );

      expect(plan?.fastCmd?.some((arg) => arg.endsWith("target.test.ts"))).toBe(
        true
      );
      expect(plan?.fullCmd).toContain(testDir);
    } finally {
      rmSync(tempRoot, { force: true, recursive: true });
    }
  });

  it("ignores untracked symlinks to directories when collecting changed lines", () => {
    const tempRoot = mkdtempSync(path.join(os.tmpdir(), "peal-mutate-link-"));

    try {
      expect(runGit(tempRoot, ["init"]).exitCode).toBe(0);
      expect(
        runGit(tempRoot, ["config", "user.email", "test@peal.example"]).exitCode
      ).toBe(0);
      expect(
        runGit(tempRoot, ["config", "user.name", "Peal Test"]).exitCode
      ).toBe(0);

      writeFileSync(path.join(tempRoot, "README.md"), "# init\n");
      expect(runGit(tempRoot, ["add", "README.md"]).exitCode).toBe(0);
      expect(runGit(tempRoot, ["commit", "-m", "init"]).exitCode).toBe(0);

      const targetDir = path.join(tempRoot, ".agents/skills/sample");
      const linkParent = path.join(tempRoot, ".claude/skills");
      mkdirSync(targetDir, { recursive: true });
      mkdirSync(linkParent, { recursive: true });
      writeFileSync(path.join(targetDir, "SKILL.md"), "line 1\nline 2\n");
      symlinkSync(
        "../../.agents/skills/sample",
        path.join(linkParent, "sample")
      );

      const changed = collectChangedLinesByFile(tempRoot, "HEAD");

      expect(changed.has(".claude/skills/sample")).toBe(false);
      expect([
        ...(changed.get(".agents/skills/sample/SKILL.md") ?? []),
      ]).toEqual([1, 2, 3]);
    } finally {
      rmSync(tempRoot, { force: true, recursive: true });
    }
  });
});
