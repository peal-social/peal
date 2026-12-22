#!/usr/bin/env bun

import { appendFileSync, writeFileSync } from "node:fs";

import {
  collectChangedFilesFromGit,
  collectWorktreeFiles,
  computeDriftScope,
  DEFAULT_BASE_REF,
  DOCS_CONTENT_DIR,
  loadDriftRules,
} from "./drift-scope.ts";
import type { DriftScopeResult } from "./drift-scope.ts";
import {
  parseStrictFlags,
  readBooleanFlag,
  readStringFlag,
} from "./lib/cli.ts";
import { runGitStdout } from "./lib/git.ts";
import { escapeTableCell } from "./lib/markdown.ts";

export const DRIFT_CHECKLIST_MARKER = "<!-- peal-docs-drift -->";

/** Commit trailer that says a page was read and is still true: `<pages>: <reason>`. */
const REVIEWED_TRAILER = "Docs-Reviewed";

interface ScopeChecklistRender {
  readonly body: string;
  readonly untouched: readonly string[];
  readonly untouchedCount: number;
}

/** Short name used in trailers: `guides/ads` for a docs page, the full path otherwise. */
const shortName = (candidate: string): string =>
  candidate.startsWith(`${DOCS_CONTENT_DIR}/`)
    ? candidate.slice(DOCS_CONTENT_DIR.length + 1).replace(/\.mdx$/u, "")
    : candidate;

/** Reads `guides/ads, platforms/x: reason` lines. A line without a reason doesn't count. */
export const parseReviewedTrailers = (
  lines: readonly string[]
): ReadonlyMap<string, string> => {
  const reviewed = new Map<string, string>();

  for (const line of lines) {
    const separator = line.indexOf(":");
    const reason = line.slice(separator + 1).trim();

    if (separator > 0 && reason.length > 0) {
      for (const page of line.slice(0, separator).split(",")) {
        reviewed.set(shortName(page.trim()), reason);
      }
    }
  }

  return reviewed;
};

const collectReviewedTrailers = (
  rootDir: string,
  baseRef: string
): ReadonlyMap<string, string> =>
  parseReviewedTrailers(
    runGitStdout(rootDir, [
      "log",
      `--format=%(trailers:key=${REVIEWED_TRAILER},valueonly,unfold)`,
      `${baseRef}..HEAD`,
    ]).split("\n")
  );

export const formatScopeChecklistComment = (
  scope: DriftScopeResult,
  reviewed: ReadonlyMap<string, string> = new Map()
): ScopeChecklistRender => {
  const changedSet = new Set(scope.changedFiles);

  const statusOf = (candidate: string): string => {
    if (changedSet.has(candidate)) {
      return "Updated";
    }

    const reason = reviewed.get(shortName(candidate));

    return reason === undefined
      ? "**Needs a look**"
      : `Still true: ${escapeTableCell(reason)}`;
  };

  const untouched = scope.candidateFiles.filter(
    (candidate) =>
      !changedSet.has(candidate) && !reviewed.has(shortName(candidate))
  );

  const untouchedCount = untouched.length;

  const statusLine =
    untouchedCount === 0
      ? "Every page that describes the code changed here is up to date."
      : `This change touches code that ${String(untouchedCount)} page${untouchedCount === 1 ? "" : "s"} describe${untouchedCount === 1 ? "s" : ""}. Update each one, or add a \`${REVIEWED_TRAILER}: <page>: <why it is still true>\` line to a commit message.`;

  const lines = [
    DRIFT_CHECKLIST_MARKER,
    "### Docs to check",
    "",
    statusLine,
    "",
    "| Page | Status |",
    "| --- | --- |",
    ...scope.candidateFiles.map(
      (candidate) =>
        `| \`${escapeTableCell(shortName(candidate))}\` | ${statusOf(candidate)} |`
    ),
  ];

  return { body: `${lines.join("\n")}\n`, untouched, untouchedCount };
};

const parseCliArgs = (argv: readonly string[]) => {
  const flags = parseStrictFlags(argv, {
    "base-ref": { type: "string" },
    "comment-out": { type: "string" },
    enforce: { type: "boolean" },
    "github-output": { type: "string" },
    "summary-out": { type: "string" },
  });

  return {
    baseRef: readStringFlag(flags, "base-ref") ?? DEFAULT_BASE_REF,
    commentOutPath: readStringFlag(flags, "comment-out") ?? "",
    enforce: readBooleanFlag(flags, "enforce"),
    githubOutputPath: readStringFlag(flags, "github-output") ?? "",
    summaryOutPath: readStringFlag(flags, "summary-out") ?? "",
  };
};

const writeOutputs = (
  githubOutputPath: string,
  hasUntouched: boolean,
  untouchedCount: number
): void => {
  if (githubOutputPath.length === 0) {
    return;
  }

  appendFileSync(
    githubOutputPath,
    `has_untouched_candidates=${hasUntouched ? "true" : "false"}\nuntouched_count=${String(untouchedCount)}\n`,
    "utf-8"
  );
};

if (import.meta.main) {
  const cli = parseCliArgs(Bun.argv.slice(2));
  const rootDir = process.cwd();

  const scope = computeDriftScope(
    [
      ...collectChangedFilesFromGit(rootDir, cli.baseRef),
      ...collectWorktreeFiles(rootDir),
    ],
    loadDriftRules(rootDir)
  );

  if (!scope.shouldRun) {
    if (cli.summaryOutPath.length > 0) {
      appendFileSync(
        cli.summaryOutPath,
        "### Docs & Skills Drift Scope\n\nNo mapped code or contract areas changed.\n",
        "utf-8"
      );
    }

    writeOutputs(cli.githubOutputPath, false, 0);
    process.stdout.write(
      `${JSON.stringify({ hasUntouchedCandidates: false, shouldRun: false, untouchedCount: 0 })}\n`
    );
    process.exit(0);
  }

  const rendered = formatScopeChecklistComment(
    scope,
    collectReviewedTrailers(rootDir, cli.baseRef)
  );

  if (cli.commentOutPath.length > 0) {
    writeFileSync(cli.commentOutPath, rendered.body, "utf-8");
  }

  if (cli.summaryOutPath.length > 0) {
    appendFileSync(cli.summaryOutPath, `${rendered.body}\n`, "utf-8");
  }

  writeOutputs(
    cli.githubOutputPath,
    rendered.untouchedCount > 0,
    rendered.untouchedCount
  );

  if (cli.enforce) {
    process.stdout.write(`${rendered.body}\n`);
    process.exitCode = rendered.untouchedCount > 0 ? 1 : 0;
  } else {
    process.stdout.write(
      `${JSON.stringify({
        changedAreas: scope.changedAreas,
        hasUntouchedCandidates: rendered.untouchedCount > 0,
        shouldRun: true,
        untouchedCount: rendered.untouchedCount,
      })}\n`
    );
  }
}
