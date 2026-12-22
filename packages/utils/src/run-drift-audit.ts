#!/usr/bin/env bun

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  DRIFT_AUDIT_JSON_SCHEMA,
  formatDriftComment,
  parseDriftAuditOutput,
  writeGithubOutputs,
} from "./drift-audit-report.ts";
import {
  collectChangedFilesFromGit,
  computeDriftScope,
  DEFAULT_BASE_REF,
  loadDriftRules,
} from "./drift-scope.ts";

const DEFAULT_AGY_MODEL = "gemini-4-neon-high";
const DEFAULT_PRINT_TIMEOUT = "10m";
const MAX_DIFF_BYTES = 120_000;
const MAX_CACHE_ENTRIES = 64;
const CACHE_FILENAME = "peal-drift-audit-cache.json";

const BLOCKED_AGY_ENV_KEYS = new Set([
  "AGY_ADC_AUTH",
  "GEMINI_API_KEY",
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GOOGLE_API_KEY",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "GOOGLE_GENAI_USE_VERTEXAI",
]);

const DriftAuditCacheSchema = Schema.Struct({
  passedKeys: Schema.Array(Schema.String),
});

const decodeDriftAuditCache = Schema.decodeUnknownOption(
  Schema.fromJsonString(DriftAuditCacheSchema)
);

export interface AuditCliArgs {
  readonly allowMissingAuth: boolean;
  readonly baseRef: string;
  readonly commentOutPath: string;
  readonly failOnDrift: boolean;
  readonly force: boolean;
  readonly githubOutputPath: string;
  readonly model: string;
  readonly noCache: boolean;
  readonly staged: boolean;
  readonly timeout: string;
}

export const parseAuditCliArgs = (
  argv: readonly string[],
  envModelValue = ""
): AuditCliArgs => {
  let allowMissingAuth = false;
  let baseRef = DEFAULT_BASE_REF;
  let commentOutPath = "";
  let failOnDrift = false;
  let force = false;
  let githubOutputPath = "";
  const envModel = envModelValue.trim();
  let model = envModel.length > 0 ? envModel : DEFAULT_AGY_MODEL;
  let noCache = false;
  let staged = false;
  let timeout = DEFAULT_PRINT_TIMEOUT;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];

    if (arg === "--base-ref" && next !== undefined) {
      baseRef = next;
      index += 1;
    } else if (arg === "--comment-out" && next !== undefined) {
      commentOutPath = next;
      index += 1;
    } else if (arg === "--github-output" && next !== undefined) {
      githubOutputPath = next;
      index += 1;
    } else if (arg === "--model" && next !== undefined) {
      model = next;
      index += 1;
    } else if (arg === "--timeout" && next !== undefined) {
      timeout = next;
      index += 1;
    } else if (arg === "--force") {
      force = true;
    } else if (arg === "--fail-on-drift") {
      failOnDrift = true;
    } else if (arg === "--allow-missing-auth") {
      allowMissingAuth = true;
    } else if (arg === "--no-cache") {
      noCache = true;
    } else if (arg === "--staged") {
      staged = true;
    }
  }

  return {
    allowMissingAuth,
    baseRef,
    commentOutPath,
    failOnDrift,
    force,
    githubOutputPath,
    model,
    noCache,
    staged,
    timeout,
  };
};

export const sanitizeAgyEnv = (
  sourceEnv: NodeJS.ProcessEnv
): NodeJS.ProcessEnv => {
  const entries: (readonly [string, string])[] = [];

  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value !== undefined && !BLOCKED_AGY_ENV_KEYS.has(key)) {
      entries.push([key, value]);
    }
  }

  return Object.fromEntries(entries);
};

export const computeDriftCacheKey = (input: {
  readonly candidateSnapshots: readonly (readonly [string, string])[];
  readonly changedAreas: readonly string[];
  readonly diffText: string;
  readonly model: string;
}): string => {
  const hash = createHash("sha256");

  hash.update(`model:${input.model}\n`);
  hash.update(`areas:${input.changedAreas.join(",")}\n`);
  hash.update(`diff:${input.diffText}\n`);

  for (const [filePath, contents] of input.candidateSnapshots) {
    hash.update(`candidate:${filePath}\n${contents}\n`);
  }

  return hash.digest("hex");
};

const runSubprocess = (
  cmd: readonly string[],
  options?: { readonly cwd?: string; readonly env?: NodeJS.ProcessEnv }
) => {
  const result = Bun.spawnSync([...cmd], {
    cwd: options?.cwd ?? process.cwd(),
    env: options?.env ?? Bun.env,
    stderr: "pipe",
    stdout: "pipe",
  });

  return {
    exitCode: result.exitCode,
    stderr: result.stderr.toString(),
    stdout: result.stdout.toString(),
  };
};

const resolveCacheFilePath = (cwd: string): string | undefined => {
  const gitPath = runSubprocess(
    ["git", "rev-parse", "--git-path", CACHE_FILENAME],
    { cwd }
  );

  if (gitPath.exitCode !== 0) {
    return undefined;
  }

  const trimmed = gitPath.stdout.trim();

  if (trimmed.length === 0) {
    return undefined;
  }

  return path.isAbsolute(trimmed) ? trimmed : path.resolve(cwd, trimmed);
};

const readPassedCacheKeys = (cachePath: string | undefined): Set<string> => {
  if (cachePath === undefined || !existsSync(cachePath)) {
    return new Set();
  }

  const raw = readFileSync(cachePath, "utf-8");
  const parsed = decodeDriftAuditCache(raw);

  return Option.isSome(parsed) ? new Set(parsed.value.passedKeys) : new Set();
};

const recordPassedCacheKey = (
  cachePath: string | undefined,
  cacheKey: string
): void => {
  if (cachePath === undefined) {
    return;
  }

  const existing = [...readPassedCacheKeys(cachePath)].filter(
    (entry) => entry !== cacheKey
  );

  const nextKeys = [...existing, cacheKey].slice(-MAX_CACHE_ENTRIES);

  writeFileSync(
    cachePath,
    `${JSON.stringify({ passedKeys: nextKeys }, null, 2)}\n`,
    "utf-8"
  );
};

const collectStagedFiles = (cwd: string): readonly string[] => {
  const stagedRun = runSubprocess(["git", "diff", "--cached", "--name-only"], {
    cwd,
  });

  if (stagedRun.exitCode !== 0) {
    throw new Error(
      `git diff --cached --name-only failed: ${stagedRun.stderr}`
    );
  }

  return stagedRun.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
};

const snapshotCandidateFiles = (
  cwd: string,
  candidateFiles: readonly string[]
): readonly (readonly [string, string])[] =>
  candidateFiles.map((relativePath) => {
    const absolutePath = path.resolve(cwd, relativePath);

    const content = existsSync(absolutePath)
      ? readFileSync(absolutePath, "utf-8")
      : "<missing>";

    return [relativePath, content];
  });

if (import.meta.main) {
  const cwd = process.cwd();

  const args = parseAuditCliArgs(
    Bun.argv.slice(2),
    Bun.env["DRIFT_AGY_MODEL"] ?? ""
  );

  const changedFiles = args.staged
    ? collectStagedFiles(cwd)
    : collectChangedFilesFromGit(cwd, args.baseRef);

  const scope = computeDriftScope(changedFiles, loadDriftRules(cwd));

  if (!scope.shouldRun && !args.force) {
    const summary =
      "No mapped code or contract areas changed; drift audit skipped.";

    writeGithubOutputs(args.githubOutputPath, [
      ["parsed", "true"],
      ["has_drift", "false"],
      ["summary", summary],
    ]);
    process.stdout.write(
      `${JSON.stringify({ findings: [], hasDrift: false, skipped: true, summary })}\n`
    );
    process.exit(0);
  }

  const diffCommand = args.staged
    ? ["git", "diff", "--cached"]
    : ["git", "diff", `${args.baseRef}...HEAD`];

  const diffRun = runSubprocess(diffCommand, { cwd });

  if (diffRun.exitCode !== 0) {
    process.stderr.write(
      `${diffCommand.join(" ")} failed: ${diffRun.stderr}\n`
    );
    process.exit(1);
  }

  const scopedDiff = diffRun.stdout.slice(0, MAX_DIFF_BYTES);

  const effectiveCandidateFiles =
    scope.candidateFiles.length > 0
      ? scope.candidateFiles
      : [
          "packages/site/src/content/docs/environment-variables.mdx",
          "packages/skills/skills/peal/SKILL.md",
        ];

  const cachePath = args.noCache ? undefined : resolveCacheFilePath(cwd);

  const cacheKey = computeDriftCacheKey({
    candidateSnapshots: snapshotCandidateFiles(cwd, effectiveCandidateFiles),
    changedAreas: scope.changedAreas,
    diffText: scopedDiff,
    model: args.model,
  });

  if (!args.noCache && readPassedCacheKeys(cachePath).has(cacheKey)) {
    const summary = "Drift audit passed from local content-hash cache.";

    writeGithubOutputs(args.githubOutputPath, [
      ["parsed", "true"],
      ["has_drift", "false"],
      ["summary", summary],
    ]);
    process.stdout.write(
      `${JSON.stringify({ cached: true, findings: [], hasDrift: false, parsed: true, summary })}\n`
    );
    process.exit(0);
  }

  const agyEnv = sanitizeAgyEnv(Bun.env);

  const authCheck = runSubprocess(["agy", "login", "--status"], {
    cwd,
    env: agyEnv,
  });

  if (authCheck.exitCode !== 0) {
    const message =
      "agy is not signed in. Authenticate with 'agy login' to run local zero-PAYG docs & skills drift audits on your subscription.";

    if (args.allowMissingAuth) {
      process.stderr.write(`[drift:audit] skipped (${message})\n`);
      process.stdout.write(
        `${JSON.stringify({ findings: [], hasDrift: false, skipped: true, summary: message })}\n`
      );
      process.exit(0);
    }

    process.stderr.write(`${message}\n`);
    process.exit(1);
  }

  const tempDir = mkdtempSync(path.join(tmpdir(), "peal-drift-audit-"));

  try {
    const diffPath = path.join(tempDir, "drift-diff.patch");
    writeFileSync(diffPath, scopedDiff, "utf-8");

    const changedAreasText =
      scope.changedAreas.length > 0
        ? scope.changedAreas.join(", ")
        : "manual-audit";

    const candidateFilesText = effectiveCandidateFiles.join(", ");

    const prompt = [
      "You are Peal's strictly read-only documentation and agent-skills drift auditor.",
      "",
      `Changed areas: ${changedAreasText}`,
      `Candidate docs/skills files to inspect: ${candidateFilesText}`,
      `Scoped diff file: ${diffPath}`,
      "",
      "Instructions:",
      `1. Read the diff at ${diffPath} and inspect ONLY the listed candidate files plus directly referenced source definitions in this repository.`,
      "2. Flag only concrete, factual drift between code/contract changes in this diff and the candidate docs, site pages, self-hosting guides, or packages/skills/skills/peal/SKILL.md (for example added, removed, or renamed API routes, CLI commands/flags, MCP tools, env vars, platform limits, pricing tiers, or Compose/Dockerfile config that contradict those files).",
      "3. Ignore formatting, phrasing preferences, and changes already updated in this diff. Never name other products anywhere.",
      "4. Return a JSON object matching the enforced schema: { hasDrift, summary, findings }.",
    ].join("\n");

    const auditRun = runSubprocess(
      [
        "agy",
        "--mode",
        "plan",
        "--model",
        args.model,
        "--output-format",
        "json",
        "--json-schema",
        DRIFT_AUDIT_JSON_SCHEMA,
        "--disable-slash-commands",
        "--print-timeout",
        args.timeout,
        "--add-dir",
        tempDir,
        `--print=${prompt}`,
      ],
      { cwd, env: agyEnv }
    );

    if (auditRun.exitCode !== 0) {
      process.stderr.write(
        `agy headless drift audit failed (exit ${String(auditRun.exitCode)}): ${auditRun.stderr}\n`
      );
      process.exit(auditRun.exitCode);
    }

    const report = parseDriftAuditOutput(auditRun.stdout);

    if (report === undefined) {
      const summary = "Drift audit returned no parseable JSON payload.";
      writeGithubOutputs(args.githubOutputPath, [
        ["parsed", "false"],
        ["has_drift", "false"],
        ["summary", summary],
      ]);
      process.stderr.write(`[drift:audit] warning: ${summary}\n`);
      process.stdout.write(
        `${JSON.stringify({ hasDrift: false, parsed: false, summary })}\n`
      );
      process.exit(0);
    }

    if (!report.hasDrift) {
      recordPassedCacheKey(cachePath, cacheKey);
    }

    if (report.hasDrift) {
      const markdown = formatDriftComment(report);

      if (args.commentOutPath.length > 0) {
        writeFileSync(args.commentOutPath, markdown, "utf-8");
      }

      process.stderr.write(`\n${markdown}\n`);
    }

    writeGithubOutputs(args.githubOutputPath, [
      ["parsed", "true"],
      ["has_drift", report.hasDrift ? "true" : "false"],
      ["summary", report.summary],
    ]);
    process.stdout.write(`${JSON.stringify({ ...report, parsed: true })}\n`);

    if (report.hasDrift && args.failOnDrift) {
      process.stderr.write(
        "Docs & skills drift detected. Update the flagged docs/skills, or bypass a false positive with PEAL_DRIFT_GATE_MODE=advisory git push.\n"
      );
      process.exit(1);
    }
  } finally {
    rmSync(tempDir, { force: true, recursive: true });
  }
}
