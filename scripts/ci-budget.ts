// Enforces per-job CI runtime budgets: runs a command, reports elapsed wall
// time against `--budget=<seconds>`, and fails the job if the command exceeds
// its budget even when it exited 0.
//
// Budgets in `.github/workflows/ci.yml` are calibrated for 4-vCPU Blacksmith
// runners. When running on GitHub-hosted fallback runners (`RUNNER_ENVIRONMENT=github-hosted`),
// budgets scale by 1.5x to account for 2-vCPU shared runners.
//
// Usage:
//   bun scripts/ci-budget.ts --job="test server (1/4)" --budget=60 -- bun scripts/run-tests.ts ...
export interface BudgetResult {
  readonly elapsedSeconds: number;
  readonly exceeded: boolean;
  readonly exitCode: number;
}

export const GITHUB_HOSTED_BUDGET_MULTIPLIER = 1.5;

const flagValue = (
  args: readonly string[],
  prefix: string
): string | undefined =>
  args.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);

/** Compute the effective runtime budget in seconds for the current runner environment. */
export const effectiveBudgetSeconds = (
  budgetSeconds: number,
  runnerEnvironment: string | undefined
): number =>
  runnerEnvironment === "github-hosted"
    ? Math.ceil(budgetSeconds * GITHUB_HOSTED_BUDGET_MULTIPLIER)
    : budgetSeconds;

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
  const baseBudgetSeconds = Number(budgetRaw);

  if (!Number.isFinite(baseBudgetSeconds) || baseBudgetSeconds <= 0) {
    throw new Error(`Invalid --budget value "${budgetRaw ?? ""}".`);
  }

  const runnerEnvironment = process.env["RUNNER_ENVIRONMENT"];

  const budgetSeconds = effectiveBudgetSeconds(
    baseBudgetSeconds,
    runnerEnvironment
  );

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

  const suffix =
    budgetSeconds === baseBudgetSeconds
      ? ""
      : ` (github-hosted ${String(GITHUB_HOSTED_BUDGET_MULTIPLIER)}x of ${String(baseBudgetSeconds)}s)`;

  process.stderr.write(
    `[budget] ${job}: ${outcome.elapsedSeconds.toFixed(1)}s / ${String(budgetSeconds)}s${suffix}\n`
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
