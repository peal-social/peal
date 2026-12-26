import type * as Aggregate from "@alchemy.run/domain/Aggregate";
import type * as Prove from "@alchemy.run/domain/Prove";

/**
 * Returns an empty array when every named invariant/transition is `Proved` or
 * `Bounded` for every listed command and every command preserves the state schema.
 */
export const holdsFor = (
  report: Prove.Report,
  rules: readonly string[],
  commands: readonly string[],
): readonly string[] => {
  const problems: string[] = [];
  const verdicts = new Map<
    string,
    readonly { readonly command: string; readonly verdict: Prove.Verdict }[]
  >();

  for (const invariant of report.invariants) {
    verdicts.set(invariant.name, invariant.commands);

    if (!invariant.initial) {
      problems.push(`${invariant.name} does not hold on the initial state`);
    }
  }

  for (const transition of report.transitions) {
    verdicts.set(transition.name, transition.commands);
  }

  for (const rule of rules) {
    const rows = verdicts.get(rule);

    if (rows === undefined) {
      problems.push(`${rule} is not a rule of ${report.aggregate}`);
      continue;
    }

    for (const command of commands) {
      const row = rows.find((each) => each.command === command);

      if (row === undefined) {
        problems.push(`${rule}: ${command} was not proved`);
      } else if (row.verdict._tag !== "Proved" && row.verdict._tag !== "Bounded") {
        problems.push(`${rule}: ${command}: ${JSON.stringify(row.verdict)}`);
      }
    }
  }

  for (const row of report.commands) {
    if (
      commands.includes(row.command) &&
      row.schema._tag !== "Proved" &&
      row.schema._tag !== "Bounded"
    ) {
      problems.push(
        `${row.command} may leave the state outside its schema: ${JSON.stringify(row.schema)}`,
      );
    }
  }

  return problems;
};

/**
 * The same aggregate with only these commands, to prove them apart from the others. A command is
 * proved from every state the rules allow, so the proof of one takes nothing from the proof of
 * another. `holdsFor` reports a command that is not among them.
 */
export const onlyCommands = (
  aggregate: Aggregate.Any,
  commands: readonly string[],
): Aggregate.Any => {
  const definition = {
    ...aggregate.definition,
    commands: aggregate.definition.commands.filter((command) => commands.includes(command.tag)),
  };

  return new Proxy(aggregate, {
    get: (target, key: keyof Aggregate.Any): unknown =>
      key === "definition" ? definition : target[key],
  });
};

/** The ad account and approval proofs take over two minutes each on a busy machine. */
export const proofTimeoutMs = 480_000;
