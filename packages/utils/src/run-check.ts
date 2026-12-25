// Runs the static check prelude once (unless skipped by `verify.ts`), then executes
// `fmt:check`, `lint`, and `fallow:dead-code` concurrently.
import { spawnCapture } from "./lib/async.ts";
import { REPO_ROOT } from "./lib/repo.ts";

interface NamedCommand {
  readonly cmd: readonly string[];
  readonly label: string;
}

const PRELUDE_COMMANDS: readonly NamedCommand[] = [
  {
    cmd: ["bun", "packages/utils/src/patch-typescript.ts", "--strict"],
    label: "patch-typescript",
  },
  {
    cmd: ["bun", "packages/utils/src/ensure-astro-sync.ts"],
    label: "ensure-astro-sync",
  },
];

const CHECK_COMMANDS: readonly NamedCommand[] = [
  { cmd: ["bun", "run", "fmt:check"], label: "fmt:check" },
  { cmd: ["bun", "run", "lint"], label: "lint" },
  { cmd: ["bun", "run", "fallow:dead-code"], label: "fallow:dead-code" },
];

const runCommandsParallel = async (
  commands: readonly NamedCommand[]
): Promise<boolean> => {
  const results = await Promise.all(
    commands.map(async (step) => ({
      label: step.label,
      result: await spawnCapture({
        cmd: step.cmd,
        cwd: REPO_ROOT,
        env: process.env,
      }),
    }))
  );

  let ok = true;

  for (const { label, result } of results) {
    if (result.exitCode !== 0) {
      ok = false;
      process.stderr.write(`\n--- [check] FAILED: ${label} ---\n`);
      process.stderr.write(`${result.output}\n`);
    }
  }

  return ok;
};

const main = async (): Promise<void> => {
  const startedAt = performance.now();

  if (process.env["PEAL_SKIP_STATIC_PRELUDE"] !== "1") {
    const preludeOk = await runCommandsParallel(PRELUDE_COMMANDS);

    if (!preludeOk) {
      process.exitCode = 1;

      return;
    }
  }

  const checksOk = await runCommandsParallel(CHECK_COMMANDS);

  if (!checksOk) {
    process.exitCode = 1;

    return;
  }

  const elapsed = ((performance.now() - startedAt) / 1000).toFixed(2);

  process.stdout.write(
    `[check] passed (fmt:check, lint, fallow:dead-code) in ${elapsed}s\n`
  );
};

if (import.meta.main) {
  await main();
}
