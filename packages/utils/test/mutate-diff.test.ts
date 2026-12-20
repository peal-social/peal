import { describe, expect, it } from "bun:test";

import { REPO_ROOT } from "../src/lib/repo.ts";
import {
  applyMutant,
  generateMutantsForFile,
  isEligibleMutationFile,
  parseUnifiedDiffLines,
  resolveTestPlanForFile,
  summarizeMutations,
} from "../src/mutate-diff.ts";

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
    const dummyMutant = {
      afterSnippet: "a !== b",
      beforeSnippet: "a === b",
      end: 10,
      file: "a.ts",
      id: "m1",
      line: 1,
      operator: "binary-equality" as const,
      replacement: "!==",
      start: 7,
    };

    const summary = summarizeMutations(
      [
        { durationMs: 100, mutant: dummyMutant, phase: 1, status: "killed" },
        { durationMs: 100, mutant: dummyMutant, phase: 1, status: "killed" },
        { durationMs: 100, mutant: dummyMutant, phase: 2, status: "timeout" },
        { durationMs: 100, mutant: dummyMutant, phase: 2, status: "survived" },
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
});
