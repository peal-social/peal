// Enforces per-job CI runtime budgets: runs a command, reports elapsed wall
// time against `--budget=<seconds>`, and fails the job if the command exceeds
// its budget even when it exited 0.
//
// Budgets in `.github/workflows/ci.yml` are calibrated directly for
// GitHub-hosted `ubuntu-latest` runners (no hidden multiplier).
//
// Usage:
//   bun scripts/ci-budget.ts --job="test server (1/8)" --budget=40 -- bun scripts/run-tests.ts ...
export interface BudgetResult {
  readonly elapsedSeconds: number;
  readonly exceeded: boolean;
  readonly exitCode: number;
}

const flagValue = (
  args: readonly string[],
  prefix: string
): string | undefined =>
  args.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);

/** Evaluates a measured duration (ms) against a budget (seconds). */
export const evaluateBudget = (
  elapsedMs: number,
  budgetSeconds: number,
  commandExitCode: number
): BudgetResult => {
  const elapsedSeconds = Number((elapsedMs / 1000).toFixed(2));
  const exceeded = elapsedMs > budgetSeconds * 1000;

  return {
    elapsedSeconds,
    exceeded,
    exitCode: commandExitCode === 0 && exceeded ? 1 : commandExitCode,
  };
};

const main = (): void => {
  const separator = process.argv.indexOf("--");

  if (separator === -1 || separator === process.argv.length - 1) {
    throw new Error(
      'Usage: bun scripts/ci-budget.ts --job="<name>" --budget=<seconds> -- <command...>'
    );
  }

  const options = process.argv.slice(2, separator);
  const command = process.argv.slice(separator + 1);
  const job = flagValue(options, "--job=") ?? command.join(" ");
  const budgetRaw = flagValue(options, "--budget=");
  const budgetSeconds = Number(budgetRaw);

  if (!Number.isFinite(budgetSeconds) || budgetSeconds <= 0) {
    throw new Error(`Invalid --budget value "${budgetRaw ?? ""}".`);
  }

  const startedAt = performance.now();

  const child = Bun.spawnSync(command, {
    env: process.env,
    stderr: "inherit",
    stdout: "inherit",
  });

  const outcome = evaluateBudget(
    performance.now() - startedAt,
    budgetSeconds,
    child.exitCode
  );

  process.stderr.write(
    `[budget] ${job}: ${outcome.elapsedSeconds.toFixed(1)}s / ${String(budgetSeconds)}s\n`
  );

  if (outcome.exceeded) {
    process.stderr.write(
      `::error::CI budget exceeded for ${job}: ${outcome.elapsedSeconds.toFixed(1)}s > ${String(budgetSeconds)}s\n`
    );
  }

  process.exitCode = outcome.exitCode;
};

if (import.meta.main) {
  main();
}
