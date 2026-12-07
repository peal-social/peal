import type * as Prove from "@alchemy.run/domain/Prove";

/**
 * Problems in a Period decision's proof: `Period.CountsNeverBelowZero` must be
 * proved, every non-`Period.` rule (the customer's) must be proved, and the
 * post-state must fit its schema.
 */
export const periodDecisionProblems = (report: Prove.DecisionReport): ReadonlyArray<string> => {
  const problems: Array<string> = [];
  const counts = report.rules.find((rule) => rule.name === "Period.CountsNeverBelowZero");
  if (counts === undefined) problems.push("Period.CountsNeverBelowZero was not checked");
  else if (counts.verdict._tag !== "Proved")
    problems.push(`Period.CountsNeverBelowZero: ${JSON.stringify(counts.verdict)}`);
  for (const rule of report.rules)
    if (!rule.name.startsWith("Period.") && rule.verdict._tag !== "Proved")
      problems.push(`${rule.name}: ${JSON.stringify(rule.verdict)}`);
  if (report.schema._tag !== "Proved") problems.push(`schema: ${JSON.stringify(report.schema)}`);
  return problems;
};
