#!/usr/bin/env bun

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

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
} from "./drift-scope.ts";

const DEFAULT_AGY_MODEL = "gemini-4-neon-high";
const DEFAULT_PRINT_TIMEOUT = "10m";
const MAX_DIFF_BYTES = 120_000;

interface AuditCliArgs {
  readonly baseRef: string;
  readonly commentOutPath: string;
  readonly force: boolean;
  readonly githubOutputPath: string;
  readonly model: string;
  readonly timeout: string;
}

const parseCliArgs = (argv: readonly string[]): AuditCliArgs => {
  let baseRef = DEFAULT_BASE_REF;
  let commentOutPath = "";
  let force = false;
  let githubOutputPath = "";
  const envModel = (Bun.env["DRIFT_AGY_MODEL"] ?? "").trim();
  let model = envModel.length > 0 ? envModel : DEFAULT_AGY_MODEL;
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
    }
  }

  return { baseRef, commentOutPath, force, githubOutputPath, model, timeout };
};

const buildSanitizedAgyEnv = (): NodeJS.ProcessEnv => {
  const blocked = new Set([
    "AGY_ADC_AUTH",
    "GEMINI_API_KEY",
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "GOOGLE_API_KEY",
    "GOOGLE_APPLICATION_CREDENTIALS",
    "GOOGLE_GENAI_USE_VERTEXAI",
  ]);

  const entries: (readonly [string, string])[] = [];

  for (const [key, value] of Object.entries(Bun.env)) {
    if (value !== undefined && !blocked.has(key)) {
      entries.push([key, value]);
    }
  }

  return Object.fromEntries(entries);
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

if (import.meta.main) {
  const args = parseCliArgs(Bun.argv.slice(2));
  const changedFiles = collectChangedFilesFromGit(process.cwd(), args.baseRef);
  const scope = computeDriftScope(changedFiles);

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

  const agyEnv = buildSanitizedAgyEnv();

  const authCheck = runSubprocess(["agy", "login", "--status"], {
    env: agyEnv,
  });

  if (authCheck.exitCode !== 0) {
    process.stderr.write(
      "agy is not signed in. Authenticate with 'agy login' (or 'agy login --no-browser' on a self-hosted runner) to run drift audits on your subscription with zero pay-as-you-go API spend.\n"
    );
    process.exit(1);
  }

  const diffRun = runSubprocess(["git", "diff", `${args.baseRef}...HEAD`], {
    cwd: process.cwd(),
  });

  if (diffRun.exitCode !== 0) {
    process.stderr.write(
      `git diff ${args.baseRef}...HEAD failed: ${diffRun.stderr}\n`
    );
    process.exit(1);
  }

  const tempDir = mkdtempSync(path.join(tmpdir(), "peal-drift-audit-"));

  try {
    const diffPath = path.join(tempDir, "drift-diff.patch");
    writeFileSync(diffPath, diffRun.stdout.slice(0, MAX_DIFF_BYTES), "utf-8");

    const changedAreasText =
      scope.changedAreas.length > 0
        ? scope.changedAreas.join(", ")
        : "manual-audit";

    const candidateFilesText =
      scope.candidateFiles.length > 0
        ? scope.candidateFiles.join(", ")
        : "packages/site/src/content/docs/environment-variables.mdx, packages/skills/skills/peal/SKILL.md";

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
      { cwd: process.cwd(), env: agyEnv }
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
      process.stdout.write(
        `${JSON.stringify({ hasDrift: false, parsed: false, summary })}\n`
      );
      process.exit(0);
    }

    if (report.hasDrift && args.commentOutPath.length > 0) {
      writeFileSync(args.commentOutPath, formatDriftComment(report), "utf-8");
    }

    writeGithubOutputs(args.githubOutputPath, [
      ["parsed", "true"],
      ["has_drift", report.hasDrift ? "true" : "false"],
      ["summary", report.summary],
    ]);
    process.stdout.write(`${JSON.stringify({ ...report, parsed: true })}\n`);
  } finally {
    rmSync(tempDir, { force: true, recursive: true });
  }
}
