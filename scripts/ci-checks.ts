// Runs every small repository check in one CI job and lists EVERY failure
// before exiting non-zero (never stops at the first failure).
import path from "node:path";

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

const checks: readonly CheckSpec[] = [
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
  {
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
  },
  {
    command: ["./node_modules/.bin/fallow", "--fail-on-stale-baseline"],
    label: "fallow (dead code, rules, duplication, complexity)",
  },
  // On pull requests, the changed-code check: what the change introduces or
  // makes worse, as annotations on the diff.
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

const main = (): void => {
  const failed: string[] = [];

  for (const check of checks) {
    process.stdout.write(`::group::${check.label}\n`);

    const result = Bun.spawnSync([...check.command], {
      cwd: repoRoot,
      env: { ...process.env, NX_TUI: "false" },
      stderr: "inherit",
      stdout: "inherit",
    });

    if (result.exitCode !== 0) {
      process.stdout.write(`::error::Check failed: ${check.label}\n`);
      failed.push(check.label);
    }

    process.stdout.write("::endgroup::\n");
  }

  if (failed.length > 0) {
    process.stderr.write(`\nFailed checks (${failed.length}):\n`);

    for (const name of failed) {
      process.stderr.write(`  - ${name}\n`);
    }

    process.exitCode = 1;
  }
};

if (import.meta.main) {
  main();
}
