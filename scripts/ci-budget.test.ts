import { describe, expect, it } from "bun:test";

import { effectiveBudgetSeconds, evaluateBudget } from "./ci-budget.ts";

describe("CI runtime budget enforcement", () => {
  it("passes when the command succeeds within budget", () => {
    expect(evaluateBudget(12_340, 35, 0)).toEqual({
      elapsedSeconds: 12.34,
      exceeded: false,
      exitCode: 0,
    });
  });

  it("fails the job when the command exceeds its budget even with exit code 0", () => {
    expect(evaluateBudget(35_500, 35, 0)).toEqual({
      elapsedSeconds: 35.5,
      exceeded: true,
      exitCode: 1,
    });
  });

  it("preserves a non-zero command exit code", () => {
    expect(evaluateBudget(2000, 35, 2)).toEqual({
      elapsedSeconds: 2,
      exceeded: false,
      exitCode: 2,
    });
  });

  it("scales budgets by 1.5x on github-hosted fallback runners only", () => {
    expect(effectiveBudgetSeconds(45, "github-hosted")).toBe(68);
    expect(effectiveBudgetSeconds(70, "github-hosted")).toBe(105);
    expect(effectiveBudgetSeconds(210, "github-hosted")).toBe(315);
    expect(effectiveBudgetSeconds(45, "self-hosted")).toBe(45);
    expect(effectiveBudgetSeconds(45, undefined)).toBe(45);
  });
});
