// Fast local pre-push check invoked by `hk.pkl`:
// Phase 1 runs formatting, Oxlint (via effect-tsgo), code-derived docs check,
// typechecking, unit tests, and SMT proofs in parallel.
// Phase 2 runs the scoped local zero-PAYG `agy` docs & skills drift audit
// whenever mapped code/contract areas changed (cached by content hash; skips
// cleanly in ~15ms on unrelated pushes or when `agy` is not signed in).
import path from "node:path";

const repoRoot = path.join(import.meta.dirname, "..");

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
    output: `${stdout}${stderr}`.trim(),
  };
};

const deterministicSteps: readonly Step[] = [
  { cmd: ["bun", "run", "check"], label: "check (fmt + effect-tsgo oxlint)" },
  { cmd: ["bun", "run", "docs:check"], label: "docs:check (zero-drift docs)" },
  { cmd: ["bun", "run", "typecheck"], label: "typecheck (tsrs + vp)" },
  { cmd: ["bun", "run", "test:unit"], label: "test:unit (scripts + vp)" },
  {
    cmd: ["bun", "run", "test:prove"],
    label: "test:prove (Node Z3 SMT proofs)",
  },
];

const buildDriftAuditStep = (): Step => {
  const gateMode = (process.env["PEAL_DRIFT_GATE_MODE"] ?? "enforce").trim();

  const cmd = [
    "bun",
    "scripts/run-drift-audit.ts",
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
  const outcomes = await Promise.all(deterministicSteps.map(runStep));
  const failed = outcomes.filter((outcome) => !outcome.ok);

  if (failed.length > 0) {
    const elapsed = ((performance.now() - startedAt) / 1000).toFixed(2);

    for (const outcome of failed) {
      process.stderr.write(`\n--- [pre-push] FAILED: ${outcome.label} ---\n`);
      process.stderr.write(`${outcome.output}\n`);
    }

    process.stderr.write(
      `[pre-push] failed (${elapsed}s): ${failed.map((outcome) => outcome.label).join(", ")}\n`
    );
    process.exitCode = 1;

    return;
  }

  let totalChecks = deterministicSteps.length;

  if (process.env["PEAL_SKIP_DRIFT_AUDIT"] !== "1") {
    const driftStep = buildDriftAuditStep();
    const driftOutcome = await runStep(driftStep);

    totalChecks += 1;

    if (!driftOutcome.ok) {
      const elapsed = ((performance.now() - startedAt) / 1000).toFixed(2);
      process.stderr.write(`\n--- [pre-push] FAILED: ${driftStep.label} ---\n`);
      process.stderr.write(`${driftOutcome.output}\n`);
      process.stderr.write(
        `[pre-push] failed (${elapsed}s): ${driftStep.label}\n`
      );
      process.exitCode = 1;

      return;
    }

    if (driftOutcome.output.includes("<!-- peal-docs-drift -->")) {
      process.stderr.write(`${driftOutcome.output}\n`);
    }
  }

  const elapsed = ((performance.now() - startedAt) / 1000).toFixed(2);
  process.stderr.write(
    `[pre-push] passed ${String(totalChecks)} checks in ${elapsed}s\n`
  );
};

if (import.meta.main) {
  await main();
}
