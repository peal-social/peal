// Fast local pre-push check invoked by `hk.pkl`: runs the same diff-selected
// checks as PR CI (format, affected lint, affected typecheck, affected unit
// tests, and scripts tests) in a few seconds before commits leave the machine.
//
// Usage:
//   bun scripts/local-pre-push.ts
import { existsSync } from "node:fs";
import path from "node:path";

import {
  affectedProjects,
  loadWorkspaceGraph,
  selectionFor,
} from "./ci-plan.ts";

const repoRoot = path.join(import.meta.dirname, "..");

const gitStdout = (args: readonly string[]): string | undefined => {
  const result = Bun.spawnSync(["git", ...args], {
    cwd: repoRoot,
    stderr: "pipe",
    stdout: "pipe",
  });

  if (result.exitCode !== 0) {
    return undefined;
  }

  return result.stdout.toString("utf-8").trim();
};

const resolveBaseRef = (): string | undefined => {
  const candidates = [
    ["merge-base", "HEAD", "origin/main"],
    ["merge-base", "HEAD", "@{upstream}"],
    ["merge-base", "HEAD", "main"],
    ["rev-parse", "HEAD~1"],
  ] as const;

  let bestSha: string | undefined;
  let bestCount = Number.POSITIVE_INFINITY;

  for (const args of candidates) {
    const sha = gitStdout(args);

    if (sha === undefined || sha === "") {
      continue;
    }

    const countRaw = gitStdout(["rev-list", "--count", `${sha}..HEAD`]);
    const count = Number(countRaw);

    if (Number.isFinite(count) && count > 0 && count < bestCount) {
      bestCount = count;
      bestSha = sha;
    }
  }

  return bestSha;
};

const changedFilesSince = (base: string): readonly string[] => {
  const raw = gitStdout(["diff", "--name-only", `${base}..HEAD`]) ?? "";

  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
};

interface Step {
  readonly cmd: readonly string[];
  readonly label: string;
}

interface StepOutcome {
  readonly label: string;
  readonly ok: boolean;
  readonly output: string;
}

const sanitizedEnv = (): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))
  ),
  NX_TUI: "false",
});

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

const heavyTypecheckProjects = new Set(["peal-server", "peal-stacks-app"]);

const typecheckParallelism = (affected: readonly string[]): string =>
  affected.some((project) => heavyTypecheckProjects.has(project)) ? "1" : "4";

const buildSteps = (
  files: readonly string[],
  affected: readonly string[],
  full: boolean,
  runUnitTests: boolean
): readonly Step[] => {
  const existingFiles = files.filter((file) =>
    existsSync(path.join(repoRoot, file))
  );

  const steps: Step[] = [
    { cmd: ["bun", "run", "fmt:check"], label: "format (bun fmt)" },
    ...(existingFiles.length > 0
      ? [
          {
            cmd: [
              "./node_modules/.bin/effect-tsgo",
              "--tsrs-lint",
              "oxlint",
              "--deny-warnings",
              "--no-error-on-unmatched-pattern",
              ...existingFiles,
            ],
            label: "lint (changed files)",
          },
        ]
      : []),
  ];

  const touchesScripts = files.some((file) => file.startsWith("scripts/"));

  if (touchesScripts || full) {
    steps.push({
      cmd: ["./node_modules/.bin/tsrs", "--noEmit", "--fast", "-p", "."],
      label: "typecheck (root scripts)",
    });
  }

  if (affected.length > 0 && !full) {
    steps.push({
      cmd: [
        "bun",
        "nx",
        "run-many",
        "-t",
        "typecheck",
        `--projects=${affected.join(",")}`,
        `--parallel=${typecheckParallelism(affected)}`,
      ],
      label: `typecheck (${affected.join(", ")})`,
    });
  }

  if (touchesScripts) {
    steps.push({
      cmd: ["bun", "test", "./scripts/"],
      label: "tests (scripts)",
    });
  }

  if (runUnitTests && affected.length > 0 && !full) {
    steps.push({
      cmd: [
        "bun",
        "scripts/run-tests.ts",
        "--group=unit",
        `--projects=${affected.join(",")}`,
      ],
      label: `tests (${affected.join(", ")})`,
    });
  }

  return steps;
};

const main = async (): Promise<void> => {
  const startedAt = performance.now();
  const base = resolveBaseRef();

  if (base === undefined) {
    return;
  }

  const files = changedFilesSince(base);

  if (files.length === 0) {
    process.stderr.write("[pre-push] no committed changes to check.\n");

    return;
  }

  const graph = await loadWorkspaceGraph();
  const affected = affectedProjects(graph, files);
  const roots = [...graph.values()].map((node) => node.root);
  const selection = selectionFor({ affected, files, roots });

  const steps = buildSteps(
    files,
    selection.affected,
    selection.full,
    selection.test_unit
  );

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
