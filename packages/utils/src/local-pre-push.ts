// Fast local pre-push check invoked by `hk.pkl`:
// Phase 1 runs `bun run verify` (change-aware, transitively graph-expanded full-stack inner loop:
// check, typecheck, affected unit suites, Z3 SMT proofs, Fern/OpenAPI, docs:check, Tear worker &
// browser models, and diff-scoped AST mutant gate on high-risk files).
// Phase 2 runs the scoped local zero-PAYG `agy` docs & skills drift audit
// whenever mapped code/contract areas changed (cached by content hash; skips
// cleanly in ~15ms on unrelated pushes or when `agy` is not signed in).
import { spawnCapture } from "./lib/async.ts";
import { REPO_ROOT } from "./lib/repo.ts";

const repoRoot = REPO_ROOT;

interface Step {
  readonly cmd: readonly string[];
  readonly label: string;
}

interface StepOutcome {
  readonly label: string;
  readonly ok: boolean;
  readonly output: string;
}

const sanitizedEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))
  );

const runStep = async (step: Step): Promise<StepOutcome> => {
  const result = await spawnCapture({
    cmd: step.cmd,
    cwd: repoRoot,
    env: sanitizedEnv(),
  });

  return {
    label: step.label,
    ok: result.exitCode === 0,
    output: result.output,
  };
};

const verifyStep: Step = {
  cmd: ["bun", "packages/utils/src/verify.ts"],
  label: "verify (change-aware full-stack inner loop + diff mutant gate)",
};

const buildDriftAuditStep = (): Step => {
  const gateMode = (process.env["PEAL_DRIFT_GATE_MODE"] ?? "enforce").trim();

  const cmd = [
    "bun",
    "packages/utils/src/run-drift-audit.ts",
    "--allow-missing-auth",
    ...(gateMode === "advisory" ? [] : ["--fail-on-drift"]),
  ];

  return {
    cmd,
    label: "drift:audit (local zero-PAYG agy docs & skills audit)",
  };
};

const reportFailure = (outcome: StepOutcome, startedAt: number): void => {
  const elapsed = ((performance.now() - startedAt) / 1000).toFixed(2);
  process.stderr.write(`\n--- [pre-push] FAILED: ${outcome.label} ---\n`);
  process.stderr.write(`${outcome.output}\n`);
  process.stderr.write(`[pre-push] failed (${elapsed}s): ${outcome.label}\n`);
  process.exitCode = 1;
};

const buildPhaseSteps = (): readonly Step[] =>
  process.env["PEAL_SKIP_DRIFT_AUDIT"] === "1"
    ? [verifyStep]
    : [verifyStep, buildDriftAuditStep()];

const runSequentialPhases = async (
  steps: readonly Step[],
  index: number,
  startedAt: number
): Promise<boolean> => {
  const step = steps[index];

  if (step === undefined) {
    return true;
  }

  const outcome = await runStep(step);

  if (!outcome.ok) {
    reportFailure(outcome, startedAt);

    return false;
  }

  if (outcome.output.includes("<!-- peal-docs-drift -->")) {
    process.stderr.write(`${outcome.output}\n`);
  }

  return await runSequentialPhases(steps, index + 1, startedAt);
};

const main = async (): Promise<void> => {
  const startedAt = performance.now();
  const steps = buildPhaseSteps();
  const allOk = await runSequentialPhases(steps, 0, startedAt);

  if (!allOk) {
    return;
  }

  const elapsed = ((performance.now() - startedAt) / 1000).toFixed(2);
  process.stdout.write(
    `[pre-push] passed ${String(steps.length)} phases in ${elapsed}s\n`
  );
};

if (import.meta.main) {
  await main();
}
