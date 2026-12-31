// Deterministic change-map script for Peal's AI Agent Docs & Skills Drift Gate.
// Maps changed source paths against DRIFT_RULES while ignoring pure test files,
// prints structured JSON to stdout, and optionally appends outputs to $GITHUB_OUTPUT.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Glob } from "bun";

import { parseStrictFlags, readStringFlag } from "./lib/cli.ts";
import { normalizeRepoPath, runGit, runGitStdout } from "./lib/git.ts";
import { REPO_ROOT } from "./lib/repo.ts";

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

/**
 * Public files outside the docs that restate facts from code. Docs pages are not listed
 * here: each one names its own `sources` in its frontmatter, see `loadDocsPageRules`.
 */
export const DRIFT_RULES: readonly DriftRule[] = [
  {
    area: "domain-api",
    candidates: ["packages/skills/skills/peal/SKILL.md"],
    patterns: ["packages/domain/src/Apis.api.ts"],
  },
  {
    area: "pricing",
    candidates: [
      "packages/site/src/lib/marketing-data.ts",
      "packages/site/src/pages/pricing.astro",
    ],
    patterns: ["packages/shared/src/Pricing.ts"],
  },
  {
    area: "platform-limits",
    candidates: [
      "packages/site/src/lib/marketing-data.ts",
      "packages/skills/skills/peal/references/publishing-rules.md",
    ],
    patterns: ["packages/shared/src/PostText.ts"],
  },
  {
    area: "self-hosting",
    candidates: ["SELF_HOST.md"],
    patterns: ["docker-compose.yaml", "Dockerfile", "update.sh"],
  },
  {
    area: "oauth-scopes",
    candidates: [
      "packages/site/src/components/blocks/home-networks.astro",
      "packages/site/src/pages/legal/privacy-policy.astro",
    ],
    patterns: ["packages/server/src/http/oauth/descriptors.ts"],
  },
];

export const DOCS_CONTENT_DIR = "packages/site/src/content/docs";

/** The site's content schema validates the frontmatter. This runs in CI without dependencies. */
const readSources = (relativePath: string, contents: string): string[] => {
  const frontmatter = /^---\n[\s\S]*?\n---\n/u.exec(contents)?.[0] ?? "";

  const block = /^sources:(?: \[\]|(?<items>(?:\n {2}- \S+)+))$/mu.exec(
    frontmatter
  );

  if (block === null) {
    throw new Error(
      `${relativePath} needs a \`sources\` list in its frontmatter: the source files its text describes, or [] if there are none.`
    );
  }

  return (block.groups?.["items"] ?? "")
    .matchAll(/- "?(?<glob>[^"\s]+)/gu)
    .map((match) => match.groups?.["glob"] ?? "")
    .filter((glob) => glob.length > 0)
    .toArray();
};

/** One rule per docs page, read from the `sources` in its frontmatter. */
export const loadDocsPageRules = (rootDir: string): readonly DriftRule[] => {
  const docsDir = path.join(rootDir, DOCS_CONTENT_DIR);

  if (!existsSync(docsDir)) {
    return [];
  }

  return [...new Glob("**/*.mdx").scanSync(docsDir)]
    .map(normalizeRepoPath)
    .toSorted()
    .map((file) => {
      const relativePath = `${DOCS_CONTENT_DIR}/${file}`;

      return {
        area: `docs/${file.replace(/\.mdx$/u, "")}`,
        candidates: [relativePath],
        patterns: readSources(
          relativePath,
          readFileSync(path.join(rootDir, relativePath), "utf-8")
        ),
      };
    });
};

export const loadDriftRules = (rootDir: string): readonly DriftRule[] => [
  ...DRIFT_RULES,
  ...loadDocsPageRules(rootDir),
];

const ignoredTestGlobs = IGNORED_TEST_PATTERNS.map(
  (pattern) => new Glob(pattern)
);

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
  files: readonly string[],
  rules: readonly DriftRule[]
): DriftScopeResult => {
  const changedFiles = [...new Set(normalizeRepoPaths(files))].toSorted();

  const eligibleFiles = changedFiles.filter((file) => !isIgnoredTestFile(file));

  const changedAreaSet = new Set<string>();
  const candidateFileSet = new Set<string>();

  for (const rule of rules) {
    const globs = rule.patterns.map((pattern) => new Glob(pattern));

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

export const parseCliArgs = (argv: readonly string[]): DriftScopeCliArgs => {
  const flags = parseStrictFlags(argv, {
    "base-ref": { type: "string" },
    files: { type: "string" },
    "github-output": { type: "string" },
  });

  const rawFiles = readStringFlag(flags, "files");
  const rawGithubOutput = readStringFlag(flags, "github-output")?.trim();

  return {
    baseRef: readStringFlag(flags, "base-ref") ?? DEFAULT_BASE_REF,
    files: rawFiles === undefined ? undefined : parseCsvPaths(rawFiles),
    githubOutputPath:
      rawGithubOutput !== undefined && rawGithubOutput.length > 0
        ? rawGithubOutput
        : undefined,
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

/** Uncommitted and untracked files, so the check also works before the first commit. */
export const collectWorktreeFiles = (rootDir: string): readonly string[] =>
  [
    ["diff", "--name-only", "HEAD"],
    ["ls-files", "--others", "--exclude-standard"],
  ].flatMap((args) =>
    normalizeRepoPaths(runGitStdout(rootDir, args).split("\n"))
  );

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
  const rootDir = options.rootDir ?? REPO_ROOT;
  const baseRef = options.baseRef ?? DEFAULT_BASE_REF;
  const files = options.files ?? collectChangedFilesFromGit(rootDir, baseRef);
  const result = computeDriftScope(files, loadDriftRules(rootDir));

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
