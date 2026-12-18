// Fast local pre-push check invoked by `hk.pkl`: runs formatting, Oxlint
// (via effect-tsgo), typechecking, and unit tests via Bun + Vite+ (`vp`).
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

const steps: readonly Step[] = [
  { cmd: ["bun", "run", "check"], label: "check (fmt + effect-tsgo oxlint)" },
  { cmd: ["bun", "run", "docs:check"], label: "docs:check (zero-drift docs)" },
  { cmd: ["bun", "run", "typecheck"], label: "typecheck (tsrs + vp)" },
  { cmd: ["bun", "run", "test:unit"], label: "test:unit (scripts + vp)" },
  {
    cmd: ["bun", "run", "test:prove"],
    label: "test:prove (Node Z3 SMT proofs)",
  },
];

const main = async (): Promise<void> => {
  const startedAt = performance.now();
  const outcomes = await Promise.all(steps.map(runStep));
  const failed = outcomes.filter((outcome) => !outcome.ok);
  const elapsed = ((performance.now() - startedAt) / 1000).toFixed(2);

  if (failed.length > 0) {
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

  process.stderr.write(
    `[pre-push] passed ${steps.length} checks in ${elapsed}s\n`
  );
};

if (import.meta.main) {
  await main();
}
