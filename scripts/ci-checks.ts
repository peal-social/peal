// Runs every small repository check in one CI job concurrently across
// independent tracks, buffers each check's output cleanly, and lists EVERY
// failure before exiting non-zero (never stops at the first failure).
import path from "node:path";

import { syncFallowChurn } from "./fallow-churn.ts";

const repoRoot = path.join(import.meta.dirname, "..");
const toolsDir = path.join(process.env["HOME"] ?? "", ".cache", "ci-tools");

// The pull request's base commit (empty on merge queue, main and schedules).
const auditBase = process.env["CI_PLAN_BASE"] ?? "";

// The owner's `fallow-accepted` label: this pull request adds a dependency or
// loosens .fallowrc.jsonc on purpose, which `fallow audit` would refuse.
const auditAccepted = process.env["FALLOW_AUDIT_ACCEPTED"] === "true";

interface CheckSpec {
  readonly command: readonly string[];
  readonly label: string;
}

interface CheckOutcome {
  readonly elapsedSeconds: number;
  readonly exitCode: number;
  readonly label: string;
  readonly output: string;
}

const fastChecks: readonly CheckSpec[] = [
  { command: ["bun", "run", "fmt:check"], label: "format (bun fmt)" },
  {
    command: [path.join(toolsDir, "actionlint"), "-color"],
    label: "workflows (actionlint)",
  },
  {
    command: [path.join(toolsDir, "zizmor"), "--format", "github", ".github"],
    label: "workflows (zizmor)",
  },
  {
    command: [
      "shellcheck",
      "--shell=sh",
      "packages/peal-cli/install/install.sh",
      "packages/peal-cli/install/install-test.sh",
    ],
    label: "installers (shellcheck)",
  },
  {
    command: ["sh", "packages/peal-cli/install/install-test.sh"],
    label: "installers (sh)",
  },
  { command: ["bun", "test", "./scripts/"], label: "scripts tests" },
  { command: ["bun", "scripts/ci-plan.ts"], label: "pr guards (ci-plan)" },
];

const nxCheck: CheckSpec = {
  command: [
    "bun",
    "nx",
    "run-many",
    "-t",
    "typegen",
    "check",
    "--exclude=tag:parked",
  ],
  label: "typegen & package checks",
};

const cachedChurnFile = path.join(repoRoot, ".fallow", "churn.json");

const fallowFull: CheckSpec = {
  command: [
    "./node_modules/.bin/fallow",
    "--fail-on-stale-baseline",
    `--churn-file=${cachedChurnFile}`,
  ],
  label: "fallow (dead code, rules, duplication, complexity)",
};

const fallowPrChecks: readonly CheckSpec[] = [
  ...(auditBase === "" || auditAccepted
    ? []
    : [
        {
          command: [
            "./node_modules/.bin/fallow",
            "audit",
            `--base=${auditBase}`,
            "--format=github-annotations",
          ],
          label: "fallow audit (changed code)",
        },
      ]),
  ...(auditBase === ""
    ? []
    : [
        {
          command: [
            "./node_modules/.bin/fallow",
            "security",
            `--changed-since=${auditBase}`,
            "--gate=new",
            "--format=github-annotations",
          ],
          label: "fallow security (changed lines)",
        },
      ]),
];

const runCheck = async (check: CheckSpec): Promise<CheckOutcome> => {
  const startedAt = performance.now();

  const child = Bun.spawn([...check.command], {
    cwd: repoRoot,
    env: { ...process.env, NX_TUI: "false" },
    stderr: "pipe",
    stdout: "pipe",
  });

  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);

  const elapsedSeconds = Number(
    ((performance.now() - startedAt) / 1000).toFixed(2)
  );

  return {
    elapsedSeconds,
    exitCode,
    label: check.label,
    output: [stdout, stderr].filter((part) => part !== "").join("\n"),
  };
};

// Sync incremental churn history into `.fallow/churn.json` first (single
// packfile prefetch when cold, <0.1s incremental update when warm), then run
// full Fallow so `.fallow/` is warm before `fallow audit` and `fallow security`
// read it in parallel.
const runFallowTrack = async (): Promise<readonly CheckOutcome[]> => {
  const syncStart = performance.now();
  let syncOutcome: CheckOutcome;

  try {
    const synced = await syncFallowChurn(cachedChurnFile);
    syncOutcome = {
      elapsedSeconds: Number(
        ((performance.now() - syncStart) / 1000).toFixed(2)
      ),
      exitCode: 0,
      label: "fallow churn sync",
      output: `mode=${synced.mode} total=${synced.total} added=${synced.added}\n`,
    };
  } catch (error) {
    return [
      {
        elapsedSeconds: Number(
          ((performance.now() - syncStart) / 1000).toFixed(2)
        ),
        exitCode: 1,
        label: "fallow churn sync",
        output: error instanceof Error ? error.message : String(error),
      },
    ];
  }

  const fullOutcome = await runCheck(fallowFull);

  if (fallowPrChecks.length === 0) {
    return [syncOutcome, fullOutcome];
  }

  const prOutcomes = await Promise.all(fallowPrChecks.map(runCheck));

  return [syncOutcome, fullOutcome, ...prOutcomes];
};

const reportOutcome = (outcome: CheckOutcome): boolean => {
  process.stdout.write(
    `::group::${outcome.label} (${outcome.elapsedSeconds.toFixed(1)}s)\n`
  );

  if (outcome.output !== "") {
    process.stdout.write(
      outcome.output.endsWith("\n") ? outcome.output : `${outcome.output}\n`
    );
  }

  const failed = outcome.exitCode !== 0;

  if (failed) {
    process.stdout.write(`::error::Check failed: ${outcome.label}\n`);
  }

  process.stdout.write("::endgroup::\n");

  return failed;
};

const main = async (): Promise<void> => {
  const [fastOutcomes, nxOutcome, fallowOutcomes] = await Promise.all([
    Promise.all(fastChecks.map(runCheck)),
    runCheck(nxCheck),
    runFallowTrack(),
  ]);

  const outcomes = [...fastOutcomes, nxOutcome, ...fallowOutcomes];

  const failed = outcomes.flatMap((outcome) =>
    reportOutcome(outcome) ? [outcome.label] : []
  );

  if (failed.length > 0) {
    process.stderr.write(
      `\nFailed checks (${failed.length}):\n${failed.map((name) => `  - ${name}`).join("\n")}\n`
    );
    process.exitCode = 1;
  }
};

if (import.meta.main) {
  await main();
}
