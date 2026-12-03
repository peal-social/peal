import type * as Prove from "@alchemy.run/domain/Prove";

/**
 * What stands between a report and "every rule holds after each command":
 * an empty list when each named rule is proved for each named command, for
 * every state and input, or for lists of the length the prover tries (it
 * then says "proved for short lists only" and names the lists). Anything
 * else (violated, not decided, not read, a rule or a command missing) is
 * listed with the prover's own words.
 */
export const holdsFor = (
  report: Prove.Report,
  rules: ReadonlyArray<string>,
  commands: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const problems: Array<string> = [];
  const verdicts = new Map<
    string,
    ReadonlyArray<{ readonly command: string; readonly verdict: Prove.Verdict }>
  >();
  for (const invariant of report.invariants) {
    verdicts.set(invariant.name, invariant.commands);
    if (!invariant.initial) problems.push(`${invariant.name} does not hold on the initial state`);
  }
  for (const transition of report.transitions) verdicts.set(transition.name, transition.commands);
  for (const rule of rules) {
    const rows = verdicts.get(rule);
    if (rows === undefined) {
      problems.push(`${rule} is not a rule of ${report.aggregate}`);
      continue;
    }
    for (const command of commands) {
      const row = rows.find((each) => each.command === command);
      if (row === undefined) problems.push(`${rule}: ${command} was not proved`);
      else if (row.verdict._tag !== "Proved" && row.verdict._tag !== "Bounded")
        problems.push(`${rule}: ${command}: ${JSON.stringify(row.verdict)}`);
    }
  }
  for (const row of report.commands)
    if (
      commands.includes(row.command) &&
      row.schema._tag !== "Proved" &&
      row.schema._tag !== "Bounded"
    )
      problems.push(
        `${row.command} may leave the state outside its schema: ${JSON.stringify(row.schema)}`,
      );
  return problems;
};

/**
 * A proof's time limit. One takes under a minute on a developer's machine
 * and two to three times that on CI's runners, beside other tasks: the
 * limit only stops a proof that will not end.
 */
export const proofLimit = 600_000;
