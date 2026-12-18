// Deterministic change-map script for Peal's AI Agent Docs & Skills Drift Gate.
// Maps changed source paths against DRIFT_RULES while ignoring pure test files,
// prints structured JSON to stdout, and optionally appends outputs to $GITHUB_OUTPUT.
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

import { Glob } from "bun";

export interface DriftRule {
  readonly area: string;
  readonly candidates: readonly string[];
  readonly patterns: readonly string[];
}

export interface DriftScopeResult {
  readonly candidateFiles: readonly string[];
  readonly changedAreas: readonly string[];
  readonly changedFiles: readonly string[];
  readonly shouldRun: boolean;
}

export interface DriftScopeCliArgs {
  readonly baseRef: string;
  readonly files: readonly string[] | undefined;
  readonly githubOutputPath: string | undefined;
}

export interface RunDriftScopeOptions {
  readonly baseRef?: string;
  readonly files?: readonly string[];
  readonly githubOutputPath?: string;
  readonly rootDir?: string;
}

export const DEFAULT_BASE_REF = "origin/main";

export const IGNORED_TEST_PATTERNS: readonly string[] = [
  "**/*.test.ts",
  "**/*.tear.ts",
];

export const DRIFT_RULES: readonly DriftRule[] = [
  {
    area: "domain-api",
    candidates: [
      "packages/site/src/content/docs/mcp.mdx",
      "packages/site/src/content/docs/sdk-and-api.mdx",
      "packages/skills/skills/peal/SKILL.md",
    ],
    patterns: [
      "packages/domain/src/Apis.api.ts",
      "packages/domain/src/**/*.command.ts",
      "packages/domain/src/**/*.view.ts",
    ],
  },
  {
    area: "cli",
    candidates: [
      "packages/site/src/content/docs/sdk-and-api.mdx",
      "packages/skills/skills/peal/SKILL.md",
    ],
    patterns: ["packages/cli/src/**"],
  },
  {
    area: "shared-contracts",
    candidates: [
      "packages/site/src/content/docs/platforms.mdx",
      "packages/site/src/lib/marketing-data.ts",
      "packages/site/src/pages/pricing.astro",
    ],
    patterns: [
      "packages/shared/src/Platforms.ts",
      "packages/shared/src/Pricing.ts",
      "packages/shared/src/Roles.ts",
      "packages/shared/src/PostText.ts",
    ],
  },
  {
    area: "self-hosting-config",
    candidates: [
      "SELF_HOST.md",
      "packages/site/src/content/docs/self-hosting.mdx",
      "packages/site/src/content/docs/environment-variables.mdx",
    ],
    patterns: [
      "packages/server/src/config/ServerConfig.ts",
      "docker-compose.yaml",
      "Dockerfile",
    ],
  },
  {
    area: "openapi",
    candidates: [
      "packages/site/src/content/docs/sdk-and-api.mdx",
      "packages/site/src/pages/index.astro",
      "packages/skills/skills/peal/SKILL.md",
    ],
    patterns: ["fern/openapi/openapi.json"],
  },
];

const ignoredTestGlobs = IGNORED_TEST_PATTERNS.map(
  (pattern) => new Glob(pattern)
);

const compiledRules = DRIFT_RULES.map((rule) => ({
  globs: rule.patterns.map((pattern) => new Glob(pattern)),
  rule,
}));

const normalizeRepoPath = (rawPath: string): string =>
  rawPath.trim().replaceAll("\\", "/").replace(/^\.\//u, "");

const normalizeRepoPaths = (rawPaths: readonly string[]): string[] => {
  const normalized: string[] = [];

  for (const rawPath of rawPaths) {
    const candidate = normalizeRepoPath(rawPath);

    if (candidate.length > 0) {
      normalized.push(candidate);
    }
  }

  return normalized;
};

export const isIgnoredTestFile = (filePath: string): boolean => {
  const normalized = normalizeRepoPath(filePath);

  if (normalized.length === 0) {
    return false;
  }

  return ignoredTestGlobs.some((glob) => glob.match(normalized));
};

export const computeDriftScope = (
  files: readonly string[]
): DriftScopeResult => {
  const changedFiles = [...new Set(normalizeRepoPaths(files))].toSorted();

  const eligibleFiles = changedFiles.filter((file) => !isIgnoredTestFile(file));

  const changedAreaSet = new Set<string>();
  const candidateFileSet = new Set<string>();

  for (const { globs, rule } of compiledRules) {
    const matched = eligibleFiles.some((file) =>
      globs.some((glob) => glob.match(file))
    );

    if (!matched) {
      continue;
    }

    changedAreaSet.add(rule.area);

    for (const candidate of rule.candidates) {
      candidateFileSet.add(candidate);
    }
  }

  const changedAreas = [...changedAreaSet].toSorted();
  const candidateFiles = [...candidateFileSet].toSorted();

  return {
    candidateFiles,
    changedAreas,
    changedFiles,
    shouldRun: changedAreas.length > 0,
  };
};

const parseCsvPaths = (rawValue: string): readonly string[] =>
  normalizeRepoPaths(rawValue.split(","));

const readFlagValue = (
  argv: readonly string[],
  index: number,
  flag: string
): string => {
  const value = argv[index + 1];

  if (value === undefined) {
    throw new Error(`Missing value for CLI flag ${flag}`);
  }

  return value;
};

export const parseCliArgs = (argv: readonly string[]): DriftScopeCliArgs => {
  let baseRef = DEFAULT_BASE_REF;
  let files: readonly string[] | undefined;
  let githubOutputPath: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];

    if (token === undefined || token === "--") {
      continue;
    }

    if (token === "--base-ref") {
      baseRef = readFlagValue(argv, index, "--base-ref");
      index += 1;
    } else if (token.startsWith("--base-ref=")) {
      baseRef = token.slice("--base-ref=".length);
    } else if (token === "--files") {
      files = parseCsvPaths(readFlagValue(argv, index, "--files"));
      index += 1;
    } else if (token.startsWith("--files=")) {
      files = parseCsvPaths(token.slice("--files=".length));
    } else if (token === "--github-output") {
      const value = readFlagValue(argv, index, "--github-output").trim();

      githubOutputPath = value.length > 0 ? value : undefined;
      index += 1;
    } else if (token.startsWith("--github-output=")) {
      const value = token.slice("--github-output=".length).trim();

      githubOutputPath = value.length > 0 ? value : undefined;
    } else {
      throw new Error(`Unknown CLI argument: ${token}`);
    }
  }

  return {
    baseRef,
    files,
    githubOutputPath,
  };
};

interface GitExecResult {
  readonly exitCode: number;
  readonly stderr: string;
  readonly stdout: string;
}

const runGit = (rootDir: string, args: readonly string[]): GitExecResult => {
  const proc = Bun.spawnSync(["git", ...args], {
    cwd: rootDir,
    stderr: "pipe",
    stdout: "pipe",
  });

  return {
    exitCode: proc.exitCode,
    stderr: new TextDecoder().decode(proc.stderr).trim(),
    stdout: new TextDecoder().decode(proc.stdout).trim(),
  };
};

export const collectChangedFilesFromGit = (
  rootDir: string,
  baseRef: string
): readonly string[] => {
  const trimmedBaseRef = baseRef.trim();

  if (trimmedBaseRef.length === 0 || trimmedBaseRef.startsWith("-")) {
    throw new Error(`Invalid base ref for drift scope diff: "${baseRef}"`);
  }

  const threeDot = runGit(rootDir, [
    "diff",
    "--name-only",
    `${trimmedBaseRef}...HEAD`,
  ]);

  if (threeDot.exitCode === 0) {
    return threeDot.stdout.length === 0
      ? []
      : normalizeRepoPaths(threeDot.stdout.split("\n"));
  }

  // Fallback for shallow clones where a merge-base cannot be computed,
  // provided the base ref itself resolves to a valid git object.
  const verify = runGit(rootDir, [
    "rev-parse",
    "--verify",
    "--quiet",
    trimmedBaseRef,
  ]);

  if (verify.exitCode === 0) {
    const twoRef = runGit(rootDir, [
      "diff",
      "--name-only",
      trimmedBaseRef,
      "HEAD",
    ]);

    if (twoRef.exitCode === 0) {
      return twoRef.stdout.length === 0
        ? []
        : normalizeRepoPaths(twoRef.stdout.split("\n"));
    }

    throw new Error(
      `Failed to compute git diff against "${trimmedBaseRef}": ${twoRef.stderr}`
    );
  }

  throw new Error(
    `Unable to resolve base ref "${trimmedBaseRef}" for drift scope diff: ${threeDot.stderr}`
  );
};

const sanitizeGithubOutputValue = (value: string): string =>
  value.replaceAll(/[\r\n]+/gu, " ").trim();

export const formatGithubOutput = (result: DriftScopeResult): string =>
  `${[
    `should_run=${result.shouldRun ? "true" : "false"}`,
    `changed_areas=${sanitizeGithubOutputValue(result.changedAreas.join(","))}`,
    `candidate_files=${sanitizeGithubOutputValue(result.candidateFiles.join(","))}`,
  ].join("\n")}\n`;

export const appendGithubOutput = (
  filePath: string,
  result: DriftScopeResult
): void => {
  mkdirSync(path.dirname(filePath), { recursive: true });
  appendFileSync(filePath, formatGithubOutput(result), "utf-8");
};

export const runDriftScope = (
  options: RunDriftScopeOptions = {}
): DriftScopeResult => {
  const rootDir = options.rootDir ?? path.join(import.meta.dirname, "..");
  const baseRef = options.baseRef ?? DEFAULT_BASE_REF;
  const files = options.files ?? collectChangedFilesFromGit(rootDir, baseRef);
  const result = computeDriftScope(files);

  if (options.githubOutputPath !== undefined) {
    appendGithubOutput(options.githubOutputPath, result);
  }

  return result;
};

interface MutableRunDriftScopeOptions {
  baseRef: string;
  files?: readonly string[];
  githubOutputPath?: string;
}

if (import.meta.main) {
  const cli = parseCliArgs(process.argv.slice(2));

  const options: MutableRunDriftScopeOptions = {
    baseRef: cli.baseRef,
  };

  if (cli.files !== undefined) {
    options.files = cli.files;
  }

  if (cli.githubOutputPath !== undefined) {
    options.githubOutputPath = cli.githubOutputPath;
  }

  const result = runDriftScope(options);

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
