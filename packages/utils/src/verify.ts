// Change-aware, transitively graph-expanded, fail-closed full-stack verification loop.
// Computes the exact affected workspace packages and verification rings from git diff
// (branch diff + working tree + untracked files), or runs every ring on root config edits / `--all`.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { Schema } from "effect";

import { runBounded, spawnCapture } from "./lib/async.ts";
import {
  parseStrictFlags,
  readBooleanFlag,
  readStringFlag,
} from "./lib/cli.ts";
import { normalizeRepoPath, runGit } from "./lib/git.ts";
import { REPO_ROOT } from "./lib/repo.ts";

const WorkspaceManifestSchema = Schema.Struct({
  dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  name: Schema.String,
  peerDependencies: Schema.optional(
    Schema.Record(Schema.String, Schema.String)
  ),
  scripts: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});

export interface WorkspaceNode {
  readonly dir: string;
  readonly hasTestScript: boolean;
  readonly name: string;
  readonly workspaceDeps: readonly string[];
}

export type VerifyRingId =
  | "check"
  | "compose"
  | "docs"
  | "docs-impact"
  | "fallow-audit"
  | "fern"
  | "mutate"
  | "postgres"
  | "prove"
  | "site"
  | "tear"
  | "tear-browser"
  | "typecheck"
  | "unit";

export interface VerifyStep {
  readonly beforeCmd?: readonly string[];
  readonly cmd: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly id: VerifyRingId;
  readonly label: string;
  readonly phase: 1 | 2 | 3;
}

export interface VerifyPlan {
  readonly affectedPackages: readonly string[];
  readonly changedFiles: readonly string[];
  readonly fullSweep: boolean;
  readonly skippedReasons: readonly string[];
  readonly steps: readonly VerifyStep[];
}

export interface VerifyStepOutcome {
  readonly durationMs: number;
  readonly id: VerifyRingId;
  readonly label: string;
  readonly ok: boolean;
  readonly output: string;
}

export interface VerifyPlanOptions {
  readonly all?: boolean;
  readonly baseRef?: string;
  readonly browserAvailable?: boolean;
  readonly dockerAvailable?: boolean;
  readonly files?: readonly string[];
  readonly postgresUrl?: string;
  readonly requireBrowser?: boolean;
  readonly rootDir?: string;
  readonly skipMutate?: boolean;
}

const FULL_SWEEP_ROOT_FILES: ReadonlySet<string> = new Set([
  ".fallowrc.jsonc",
  "bun.lock",
  "bunfig.toml",
  "oxfmt.config.ts",
  "oxlint.config.ts",
  "package.json",
  "tsconfig.base.json",
  "tsconfig.json",
  "vite.config.ts",
]);

const COMPOSE_TRIGGER_FILES: ReadonlySet<string> = new Set([
  "Dockerfile",
  "docker-compose.yaml",
]);

export const LIVE_POSTGRES_TEST_FILES = [
  "packages/e2e/test/postgres-persistence.test.ts",
  "packages/server/test/emptied-logs.test.ts",
  "packages/server/test/emptied-logs-postgres.test.ts",
  "packages/server/test/postgres-platform-store.test.ts",
  "packages/server/test/auth-2fa-and-delete-user.test.ts",
  "packages/server/test/readiness.test.ts",
  "packages/server/test/restore-runbook-access.test.ts",
  "packages/server/test/restore-runbook-posts.test.ts",
] as const;

interface RawWorkspaceNode {
  readonly depNames: readonly string[];
  readonly dir: string;
  readonly hasTestScript: boolean;
  readonly name: string;
}

const collectWorkspaceDepNames = (
  manifest: Schema.Schema.Type<typeof WorkspaceManifestSchema>
): readonly string[] => {
  const depNames = new Set<string>();

  for (const depMap of [
    manifest.dependencies ?? {},
    manifest.devDependencies ?? {},
    manifest.peerDependencies ?? {},
  ]) {
    for (const [depName, version] of Object.entries(depMap)) {
      if (version.startsWith("workspace:")) {
        depNames.add(depName);
      }
    }
  }

  return [...depNames].toSorted();
};

const readRawWorkspaceNode = (
  packagesDir: string,
  dir: string
): RawWorkspaceNode | undefined => {
  const manifestPath = path.join(packagesDir, dir, "package.json");

  if (!existsSync(manifestPath)) {
    return undefined;
  }

  const manifest = Schema.decodeUnknownSync(
    Schema.fromJsonString(WorkspaceManifestSchema)
  )(readFileSync(manifestPath, "utf-8"));

  return {
    depNames: collectWorkspaceDepNames(manifest),
    dir,
    hasTestScript: manifest.scripts?.["test"] !== undefined,
    name: manifest.name,
  };
};

export const loadWorkspaceGraph = (
  rootDir: string = REPO_ROOT
): readonly WorkspaceNode[] => {
  const packagesDir = path.join(rootDir, "packages");

  if (!existsSync(packagesDir)) {
    return [];
  }

  const dirs = readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();

  const rawNodes = dirs
    .map((dir) => readRawWorkspaceNode(packagesDir, dir))
    .filter((node): node is RawWorkspaceNode => node !== undefined);

  const nameToDir = new Map(rawNodes.map((node) => [node.name, node.dir]));

  return rawNodes.map((node) => ({
    dir: node.dir,
    hasTestScript: node.hasTestScript,
    name: node.name,
    workspaceDeps: node.depNames
      .map((depName) => nameToDir.get(depName))
      .filter((dir): dir is string => dir !== undefined)
      .toSorted(),
  }));
};

const buildReverseEdgeMap = (
  graph: readonly WorkspaceNode[]
): ReadonlyMap<string, readonly string[]> => {
  const reverseEdges = new Map<string, string[]>();

  for (const node of graph) {
    for (const depDir of node.workspaceDeps) {
      const dependents = reverseEdges.get(depDir) ?? [];
      dependents.push(node.dir);
      reverseEdges.set(depDir, dependents);
    }
  }

  return reverseEdges;
};

export const expandAffectedPackages = (
  graph: readonly WorkspaceNode[],
  directDirs: readonly string[]
): readonly string[] => {
  const reverseEdges = buildReverseEdgeMap(graph);
  const knownDirs = new Set(graph.map((node) => node.dir));
  const queue = [...new Set(directDirs.filter((dir) => knownDirs.has(dir)))];
  const visited = new Set<string>(queue);

  while (queue.length > 0) {
    const current = queue.shift();

    if (current === undefined) {
      break;
    }

    for (const dependent of reverseEdges.get(current) ?? []) {
      if (!visited.has(dependent)) {
        visited.add(dependent);
        queue.push(dependent);
      }
    }
  }

  return [...visited].toSorted();
};

export const resolveDefaultBaseRef = (rootDir: string = REPO_ROOT): string => {
  for (const candidate of ["origin/main", "main"]) {
    const check = runGit(rootDir, [
      "rev-parse",
      "--verify",
      "--quiet",
      candidate,
    ]);

    if (check.exitCode === 0) {
      return candidate;
    }
  }

  return "HEAD";
};

export const collectChangedFiles = (
  rootDir: string,
  baseRef: string
): readonly string[] => {
  const files = new Set<string>();

  const addLines = (output: string): void => {
    for (const line of output.split("\n")) {
      const normalized = normalizeRepoPath(line);

      if (normalized.length > 0) {
        files.add(normalized);
      }
    }
  };

  if (baseRef !== "HEAD") {
    const branchDiff = runGit(rootDir, [
      "diff",
      "--name-only",
      `${baseRef}...HEAD`,
    ]);

    if (branchDiff.exitCode === 0) {
      addLines(branchDiff.stdout);
    }
  }

  const worktreeDiff = runGit(rootDir, ["diff", "--name-only", "HEAD"]);

  if (worktreeDiff.exitCode === 0) {
    addLines(worktreeDiff.stdout);
  }

  const untracked = runGit(rootDir, [
    "ls-files",
    "--others",
    "--exclude-standard",
  ]);

  if (untracked.exitCode === 0) {
    addLines(untracked.stdout);
  }

  return [...files].toSorted();
};

export const hasChromiumHeadlessShell = (): boolean => {
  const cacheCandidates = [
    path.join(os.homedir(), "Library", "Caches", "ms-playwright"),
    path.join(os.homedir(), ".cache", "ms-playwright"),
  ];

  for (const cacheDir of cacheCandidates) {
    if (!existsSync(cacheDir)) {
      continue;
    }

    const entries = readdirSync(cacheDir);

    if (entries.some((name) => name.startsWith("chromium_headless_shell-"))) {
      return true;
    }
  }

  return false;
};

const isFullSweepTrigger = (filePath: string): boolean =>
  FULL_SWEEP_ROOT_FILES.has(filePath) ||
  filePath.startsWith(".github/workflows/");

const extractDirectPackageDirs = (
  changedFiles: readonly string[]
): readonly string[] => {
  const dirs = new Set<string>();

  for (const file of changedFiles) {
    if (!file.startsWith("packages/")) {
      continue;
    }

    const [, pkgDir] = file.split("/");

    if (pkgDir !== undefined && pkgDir.length > 0) {
      dirs.add(pkgDir);
    }
  }

  return [...dirs].toSorted();
};

const addUnitSteps = (
  steps: VerifyStep[],
  fullSweep: boolean,
  affectedPackages: readonly string[],
  affectedSet: ReadonlySet<string>,
  nodeByDir: ReadonlyMap<string, WorkspaceNode>
): void => {
  if (fullSweep) {
    steps.push({
      cmd: ["bun", "run", "test:unit"],
      id: "unit",
      label: "test:unit (all workspace packages + repo invariants)",
      phase: 2,
    });

    return;
  }

  if (affectedPackages.length === 0) {
    return;
  }

  const filterArgs: string[] = [];

  for (const dir of affectedPackages) {
    const node = nodeByDir.get(dir);

    if (node !== undefined && node.hasTestScript) {
      filterArgs.push("-F", node.name);
    }
  }

  if (filterArgs.length > 0) {
    steps.push({
      cmd: ["vp", "run", "--no-cache", ...filterArgs, "test"],
      id: "unit",
      label: `test:unit (affected: ${affectedPackages.join(", ")})`,
      phase: 2,
    });
  }

  if (affectedSet.has("utils")) {
    steps.push({
      cmd: ["bun", "test", "./packages/utils/test/"],
      id: "unit",
      label: "test:unit (packages/utils invariants & tooling)",
      phase: 2,
    });
  }
};

const hasAnyPackage = (
  fullSweep: boolean,
  affectedSet: ReadonlySet<string>,
  packages: readonly string[]
): boolean => fullSweep || packages.some((pkg) => affectedSet.has(pkg));

const addContractSteps = (
  steps: VerifyStep[],
  fullSweep: boolean,
  affectedSet: ReadonlySet<string>
): void => {
  if (hasAnyPackage(fullSweep, affectedSet, ["domain"])) {
    steps.push({
      cmd: ["bun", "run", "test:prove"],
      id: "prove",
      label: "test:prove (Z3 SMT formal proofs)",
      phase: 2,
    });
  }

  if (hasAnyPackage(fullSweep, affectedSet, ["domain", "sdk"])) {
    steps.push({
      cmd: ["bun", "run", "fern:check"],
      id: "fern",
      label: "fern:check (OpenAPI 3.1.0 + Fern SDK contract)",
      phase: 2,
    });
  }

  if (
    hasAnyPackage(fullSweep, affectedSet, [
      "domain",
      "cli",
      "skills",
      "site",
      "utils",
    ])
  ) {
    steps.push({
      cmd: ["bun", "run", "docs:check"],
      id: "docs",
      label: "docs:check (zero documentation drift)",
      phase: 2,
    });
  }
};

const addBrowserTearStep = (
  steps: VerifyStep[],
  skippedReasons: string[],
  options: VerifyPlanOptions
): void => {
  const browserReady = options.browserAvailable ?? hasChromiumHeadlessShell();

  if (browserReady || options.requireBrowser === true) {
    steps.push({
      cmd: ["bun", "run", "test:tear:browser"],
      id: "tear-browser",
      label: "test:tear:browser (@anomaly/tear-browser Chromium model)",
      phase: 3,
    });

    return;
  }

  skippedReasons.push(
    "tear-browser skipped: Playwright chromium-headless-shell not installed locally (install via playwright-core install chromium-headless-shell or pass --require-browser)."
  );
};

const addTearSteps = (
  steps: VerifyStep[],
  skippedReasons: string[],
  fullSweep: boolean,
  affectedSet: ReadonlySet<string>,
  options: VerifyPlanOptions
): void => {
  if (hasAnyPackage(fullSweep, affectedSet, ["server", "domain"])) {
    steps.push({
      cmd: ["bun", "run", "test:tear"],
      id: "tear",
      label: "test:tear (concurrent Effect worker models)",
      phase: 2,
    });
  }

  if (hasAnyPackage(fullSweep, affectedSet, ["app", "ui", "e2e"])) {
    addBrowserTearStep(steps, skippedReasons, options);
  }
};

const addComposeStep = (
  steps: VerifyStep[],
  skippedReasons: string[],
  options: VerifyPlanOptions
): void => {
  const dockerReady = options.dockerAvailable ?? Bun.which("docker") !== null;

  if (!dockerReady) {
    skippedReasons.push("compose skipped: docker CLI not found in PATH.");

    return;
  }

  steps.push({
    cmd: ["docker", "compose", "config", "--services"],
    env: {
      BETTER_AUTH_SECRET: "local-verify-compose-placeholder-secret-32chars",
      PEAL_ENCRYPTION_KEY: "local-verify-compose-placeholder-secret-32chars",
    },
    id: "compose",
    label: "compose (2-container self-host config validation)",
    phase: 2,
  });
};

const addPostgresStep = (
  steps: VerifyStep[],
  skippedReasons: string[],
  fullSweep: boolean,
  affectedSet: ReadonlySet<string>,
  options: VerifyPlanOptions
): void => {
  if (!hasAnyPackage(fullSweep, affectedSet, ["server", "e2e"])) {
    return;
  }

  const postgresUrl = (
    options.postgresUrl ??
    process.env["PEAL_TEST_POSTGRES_URL"] ??
    ""
  ).trim();

  if (postgresUrl.length === 0) {
    skippedReasons.push(
      "postgres skipped: PEAL_TEST_POSTGRES_URL is not set locally (set PEAL_TEST_POSTGRES_URL to run live PostgreSQL 18 tests for @peal/e2e and @peal/server)."
    );

    return;
  }

  steps.push({
    cmd: [
      "bun",
      "test",
      "--preload",
      "./packages/utils/src/test-preload.ts",
      ...LIVE_POSTGRES_TEST_FILES,
    ],
    env: { PEAL_TEST_POSTGRES_URL: postgresUrl },
    id: "postgres",
    label: "postgres-persistence (PostgreSQL 18 live E2E & server suites)",
    phase: 2,
  });
};

const addInfraSteps = (
  steps: VerifyStep[],
  skippedReasons: string[],
  fullSweep: boolean,
  affectedSet: ReadonlySet<string>,
  uniqueFiles: readonly string[],
  options: VerifyPlanOptions
): void => {
  if (hasAnyPackage(fullSweep, affectedSet, ["site"])) {
    steps.push({
      beforeCmd: ["vp", "run", "--cache", "-F", "@peal/site", "build"],
      cmd: ["bun", "run", "site:check"],
      id: "site",
      label: "site:check (build site + links, docs snippets & MDX hygiene)",
      phase: 2,
    });
  }

  const composeTouched =
    fullSweep ||
    uniqueFiles.some(
      (file) =>
        COMPOSE_TRIGGER_FILES.has(file) ||
        file === "packages/server/src/config/ServerConfig.ts"
    );

  if (composeTouched) {
    addComposeStep(steps, skippedReasons, options);
  }

  addPostgresStep(steps, skippedReasons, fullSweep, affectedSet, options);
};

export const computeVerifyPlan = (
  graph: readonly WorkspaceNode[],
  options: VerifyPlanOptions = {}
): VerifyPlan => {
  const rootDir = options.rootDir ?? REPO_ROOT;
  const baseRef = options.baseRef ?? resolveDefaultBaseRef(rootDir);

  const changedFiles = (
    options.files === undefined
      ? collectChangedFiles(rootDir, baseRef)
      : options.files.map(normalizeRepoPath).filter((item) => item.length > 0)
  ).toSorted();

  const uniqueFiles = [...new Set(changedFiles)];

  const fullSweep =
    options.all === true || uniqueFiles.some(isFullSweepTrigger);

  const directDirs = extractDirectPackageDirs(uniqueFiles);

  const affectedPackages = fullSweep
    ? graph.map((node) => node.dir).toSorted()
    : expandAffectedPackages(graph, directDirs);

  const affectedSet = new Set(affectedPackages);
  const nodeByDir = new Map(graph.map((node) => [node.dir, node]));
  const skippedReasons: string[] = [];

  const steps: VerifyStep[] = [
    {
      cmd: ["bun", "run", "check"],
      env: { PEAL_SKIP_STATIC_PRELUDE: "1" },
      id: "check",
      label: "check (fmt + effect-tsgo oxlint + fallow dead-code)",
      phase: 1,
    },
    {
      cmd: ["bun", "run", "typecheck"],
      env: { PEAL_SKIP_STATIC_PRELUDE: "1" },
      id: "typecheck",
      label: "typecheck (tsrs + vp workspace)",
      phase: 1,
    },
    {
      cmd: ["fallow", "audit", "--base", baseRef],
      id: "fallow-audit",
      label: "fallow:audit (PR diff complexity, duplication & dead-code gate)",
      phase: 2,
    },
  ];

  addUnitSteps(steps, fullSweep, affectedPackages, affectedSet, nodeByDir);
  addContractSteps(steps, fullSweep, affectedSet);

  if (uniqueFiles.length > 0) {
    steps.push({
      cmd: ["bun", "run", "docs:impact", "--base-ref", baseRef],
      id: "docs-impact",
      label: "docs:impact (pages that describe the changed code)",
      phase: 2,
    });
  }

  addTearSteps(steps, skippedReasons, fullSweep, affectedSet, options);

  if (options.skipMutate !== true && (fullSweep || uniqueFiles.length > 0)) {
    steps.push({
      cmd: ["bun", "packages/utils/src/mutate-diff.ts", "--base", baseRef],
      // As in CI: every mutant runs a whole suite, and the live database would only slow it down.
      env: { PEAL_TEST_POSTGRES_URL: "" },
      id: "mutate",
      label: "mutate:diff (AST diff-scoped mutant gate on high-risk files)",
      phase: 3,
    });
  }

  addInfraSteps(
    steps,
    skippedReasons,
    fullSweep,
    affectedSet,
    uniqueFiles,
    options
  );

  return {
    affectedPackages,
    changedFiles: uniqueFiles,
    fullSweep,
    skippedReasons,
    steps,
  };
};

const sanitizedEnv = (
  rootDir: string,
  extra?: Readonly<Record<string, string>>
): NodeJS.ProcessEnv => {
  const base: NodeJS.ProcessEnv = {};

  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_") && value !== undefined) {
      base[key] = value;
    }
  }

  const localBin = path.join(rootDir, "node_modules", ".bin");
  const currentPath = base["PATH"] ?? "";
  base["PATH"] =
    currentPath.length > 0
      ? `${localBin}${path.delimiter}${currentPath}`
      : localBin;

  if (extra !== undefined) {
    for (const [key, value] of Object.entries(extra)) {
      base[key] = value;
    }
  }

  return base;
};

const runStep = async (
  rootDir: string,
  step: VerifyStep
): Promise<VerifyStepOutcome> => {
  const startedAt = performance.now();
  const env = sanitizedEnv(rootDir, step.env);

  if (step.beforeCmd !== undefined) {
    const pre = await spawnCapture({
      cmd: step.beforeCmd,
      cwd: rootDir,
      env,
    });

    if (pre.exitCode !== 0) {
      return {
        durationMs: Math.round(performance.now() - startedAt),
        id: step.id,
        label: step.label,
        ok: false,
        output: pre.output,
      };
    }
  }

  const result = await spawnCapture({ cmd: step.cmd, cwd: rootDir, env });

  return {
    durationMs: Math.round(performance.now() - startedAt),
    id: step.id,
    label: step.label,
    ok: result.exitCode === 0,
    output: result.output,
  };
};

const printDryRun = (plan: VerifyPlan, jsonOutput: boolean): void => {
  if (jsonOutput) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);

    return;
  }

  process.stdout.write(
    `[verify] mode=${plan.fullSweep ? "full-sweep" : "affected"} changed=${String(plan.changedFiles.length)} affected=[${plan.affectedPackages.join(", ")}]\n`
  );

  for (const step of plan.steps) {
    process.stdout.write(
      `  - [phase ${String(step.phase)}] ${step.label} -> ${step.cmd.join(" ")}\n`
    );
  }

  for (const reason of plan.skippedReasons) {
    process.stdout.write(`  ! ${reason}\n`);
  }
};

interface MutableVerifyPlanOptions {
  all: boolean;
  baseRef?: string;
  files?: readonly string[];
  requireBrowser: boolean;
  rootDir: string;
  skipMutate: boolean;
}

interface ParsedVerifyCli {
  readonly dryRun: boolean;
  readonly jsonOutput: boolean;
  readonly planOptions: MutableVerifyPlanOptions;
}

const parseVerifyCli = (argv: readonly string[]): ParsedVerifyCli => {
  const flags = parseStrictFlags(argv, {
    all: { default: false, type: "boolean" },
    base: { type: "string" },
    "dry-run": { default: false, type: "boolean" },
    files: { type: "string" },
    json: { default: false, type: "boolean" },
    "require-browser": { default: false, type: "boolean" },
    "skip-mutate": { default: false, type: "boolean" },
  });

  const baseArg = readStringFlag(flags, "base");
  const filesArg = readStringFlag(flags, "files");

  const planOptions: MutableVerifyPlanOptions = {
    all: readBooleanFlag(flags, "all"),
    requireBrowser: readBooleanFlag(flags, "require-browser"),
    rootDir: REPO_ROOT,
    skipMutate: readBooleanFlag(flags, "skip-mutate"),
  };

  if (baseArg !== undefined) {
    planOptions.baseRef = baseArg;
  }

  if (filesArg !== undefined) {
    planOptions.files = filesArg
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }

  return {
    dryRun: readBooleanFlag(flags, "dry-run"),
    jsonOutput: readBooleanFlag(flags, "json"),
    planOptions,
  };
};

// Phase 1: static checks in parallel after the single read/write prelude runs once up front
// Phase 2: bounded parallel suites (concurrency 3 to prevent CPU saturation timeouts)
// Phase 3: sequential browser model + diff-scoped mutation gate with clean CPU headroom
const PHASE_CONCURRENCY: readonly (readonly [1 | 2 | 3, number])[] = [
  [1, 2],
  [2, 3],
  [3, 1],
];

const runPhaseSequence = async (
  rootDir: string,
  plan: VerifyPlan,
  index: number,
  collected: VerifyStepOutcome[]
): Promise<readonly VerifyStepOutcome[]> => {
  const spec = PHASE_CONCURRENCY[index];

  if (spec === undefined) {
    return collected;
  }

  const [phase, concurrency] = spec;
  const phaseSteps = plan.steps.filter((step) => step.phase === phase);

  const outcomes = await runBounded(
    phaseSteps,
    concurrency,
    async (step) => await runStep(rootDir, step)
  );

  collected.push(...outcomes);

  if (outcomes.some((outcome) => !outcome.ok)) {
    return collected;
  }

  return await runPhaseSequence(rootDir, plan, index + 1, collected);
};

const runStaticPrelude = async (
  rootDir: string
): Promise<VerifyStepOutcome | undefined> => {
  const startedAt = performance.now();
  const env = sanitizedEnv(rootDir);

  const [patchResult, astroResult] = await Promise.all([
    spawnCapture({
      cmd: ["bun", "packages/utils/src/patch-typescript.ts", "--strict"],
      cwd: rootDir,
      env,
    }),
    spawnCapture({
      cmd: ["bun", "packages/utils/src/ensure-astro-sync.ts"],
      cwd: rootDir,
      env,
    }),
  ]);

  if (patchResult.exitCode === 0 && astroResult.exitCode === 0) {
    return undefined;
  }

  return {
    durationMs: Math.round(performance.now() - startedAt),
    id: "check",
    label: "static prelude (effect-tsgo patch + astro sync)",
    ok: false,
    output: [patchResult.output, astroResult.output]
      .filter((text) => text.length > 0)
      .join("\n"),
  };
};

const executePlanPhases = async (
  rootDir: string,
  plan: VerifyPlan
): Promise<readonly VerifyStepOutcome[]> => {
  const preludeFailure = await runStaticPrelude(rootDir);

  if (preludeFailure !== undefined) {
    return [preludeFailure];
  }

  return await runPhaseSequence(rootDir, plan, 0, []);
};

const emitVerifyReport = (
  plan: VerifyPlan,
  allOutcomes: readonly VerifyStepOutcome[],
  elapsedMs: number,
  jsonOutput: boolean
): void => {
  const failed = allOutcomes.filter((outcome) => !outcome.ok);

  if (jsonOutput) {
    process.stdout.write(
      `${JSON.stringify(
        {
          affectedPackages: plan.affectedPackages,
          changedFiles: plan.changedFiles,
          elapsedMs,
          fullSweep: plan.fullSweep,
          ok: failed.length === 0,
          outcomes: allOutcomes.map((item) => ({
            durationMs: item.durationMs,
            id: item.id,
            label: item.label,
            ok: item.ok,
          })),
          skippedReasons: plan.skippedReasons,
        },
        null,
        2
      )}\n`
    );

    return;
  }

  for (const outcome of allOutcomes) {
    const tag = outcome.ok ? "PASS" : "FAIL";
    const secs = (outcome.durationMs / 1000).toFixed(2);
    process.stdout.write(`[verify] ${tag} ${outcome.label} (${secs}s)\n`);
  }

  for (const outcome of failed) {
    process.stderr.write(`\n--- [verify] FAILED: ${outcome.label} ---\n`);
    process.stderr.write(`${outcome.output}\n`);
  }

  process.stdout.write(
    `[verify] ${failed.length === 0 ? "passed" : "failed"} ${String(allOutcomes.length)} checks in ${(elapsedMs / 1000).toFixed(2)}s\n`
  );
};

const emitPlanHeader = (plan: VerifyPlan): void => {
  process.stdout.write(
    `[verify] mode=${plan.fullSweep ? "full-sweep" : "affected"} changed=${String(plan.changedFiles.length)} affected=[${plan.affectedPackages.join(", ")}] steps=${String(plan.steps.length)}\n`
  );

  for (const reason of plan.skippedReasons) {
    process.stdout.write(`[verify] note: ${reason}\n`);
  }
};

const main = async (): Promise<void> => {
  const { dryRun, jsonOutput, planOptions } = parseVerifyCli(
    process.argv.slice(2)
  );

  const plan = computeVerifyPlan(loadWorkspaceGraph(REPO_ROOT), planOptions);

  if (dryRun) {
    printDryRun(plan, jsonOutput);

    return;
  }

  const startedAt = performance.now();

  if (!jsonOutput) {
    emitPlanHeader(plan);
  }

  const allOutcomes = await executePlanPhases(REPO_ROOT, plan);
  const elapsedMs = Math.round(performance.now() - startedAt);
  emitVerifyReport(plan, allOutcomes, elapsedMs, jsonOutput);

  if (allOutcomes.some((outcome) => !outcome.ok)) {
    process.exitCode = 1;
  }
};

if (import.meta.main) {
  await main();
}
