import { describe, expect, it } from "bun:test";

import { evaluateBudget } from "./ci-budget.ts";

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
});
