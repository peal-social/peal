// Fast local pre-push check invoked by `hk.pkl`:
// Phase 1 runs `bun run verify` (change-aware, transitively graph-expanded full-stack inner loop:
// check, typecheck, affected unit suites, Z3 SMT proofs, Fern/OpenAPI, docs:check, Tear worker &
// browser models, and diff-scoped AST mutant gate on high-risk files).
// Phase 2 runs the scoped local zero-PAYG `agy` docs & skills drift audit
// whenever mapped code/contract areas changed (cached by content hash; skips
// cleanly in ~15ms on unrelated pushes or when `agy` is not signed in).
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
  const proc = Bun.spawn([...step.cmd], {
    cwd: repoRoot,
    env: sanitizedEnv(),
    stderr: "pipe",
    stdout: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  return {
    label: step.label,
    ok: exitCode === 0,
    output: `${stdout}\n${stderr}`.trim(),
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

const main = async (): Promise<void> => {
  const startedAt = performance.now();
  const verifyOutcome = await runStep(verifyStep);

  if (!verifyOutcome.ok) {
    const elapsed = ((performance.now() - startedAt) / 1000).toFixed(2);

    process.stderr.write(
      `\n--- [pre-push] FAILED: ${verifyOutcome.label} ---\n`
    );
    process.stderr.write(`${verifyOutcome.output}\n`);
    process.stderr.write(
      `[pre-push] failed (${elapsed}s): ${verifyOutcome.label}\n`
    );
    process.exitCode = 1;

    return;
  }

  let totalChecks = 1;

  if (process.env["PEAL_SKIP_DRIFT_AUDIT"] !== "1") {
    const driftStep = buildDriftAuditStep();
    const driftOutcome = await runStep(driftStep);

    totalChecks += 1;

    if (!driftOutcome.ok) {
      const elapsed = ((performance.now() - startedAt) / 1000).toFixed(2);
      process.stderr.write(
        `\n--- [pre-push] FAILED: ${driftOutcome.label} ---\n`
      );
      process.stderr.write(`${driftOutcome.output}\n`);
      process.stderr.write(
        `[pre-push] failed (${elapsed}s): ${driftOutcome.label}\n`
      );
      process.exitCode = 1;

      return;
    }

    if (driftOutcome.output.includes("<!-- peal-docs-drift -->")) {
      process.stderr.write(`${driftOutcome.output}\n`);
    }
  }

  const elapsed = ((performance.now() - startedAt) / 1000).toFixed(2);
  process.stdout.write(
    `[pre-push] passed ${String(totalChecks)} phases in ${elapsed}s\n`
  );
};

if (import.meta.main) {
  await main();
}
