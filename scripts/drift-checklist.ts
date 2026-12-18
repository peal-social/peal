#!/usr/bin/env bun

import { appendFileSync, writeFileSync } from "node:fs";

import {
  collectChangedFilesFromGit,
  computeDriftScope,
  DEFAULT_BASE_REF,
} from "./drift-scope.ts";
import type { DriftScopeResult } from "./drift-scope.ts";

export const DRIFT_CHECKLIST_MARKER = "<!-- peal-docs-drift -->";

export interface ScopeChecklistRender {
  readonly body: string;
  readonly untouchedCount: number;
}

const escapeTableCell = (value: string): string =>
  value
    .replaceAll("|", "\\|")
    .replaceAll(/\r?\n+/gu, " ")
    .trim();

export const formatScopeChecklistComment = (
  scope: DriftScopeResult
): ScopeChecklistRender => {
  const changedSet = new Set(scope.changedFiles);
  let untouchedCount = 0;

  const rows = scope.candidateFiles.map((candidate) => {
    const updated = changedSet.has(candidate);

    if (!updated) {
      untouchedCount += 1;
    }

    return `| \`${escapeTableCell(candidate)}\` | ${updated ? "Updated in PR" : "Not updated in PR"} |`;
  });

  const areasText =
    scope.changedAreas.length > 0
      ? scope.changedAreas.map((area) => `\`${area}\``).join(", ")
      : "`none`";

  const statusLine =
    untouchedCount === 0
      ? "All mapped candidate docs and skills were updated in this PR."
      : `${String(untouchedCount)} mapped candidate file${untouchedCount === 1 ? "" : "s"} not yet updated in this PR. Run \`bun run drift:audit\` locally (or let the \`pre-push\` hook verify) to confirm zero semantic drift.`;

  const lines = [
    DRIFT_CHECKLIST_MARKER,
    "### Docs & Skills Drift Checklist",
    "",
    `Changed mapped areas: ${areasText}. ${statusLine}`,
    "",
    "| Candidate file | Status |",
    "| --- | --- |",
    ...rows,
  ];

  return {
    body: `${lines.join("\n")}\n`,
    untouchedCount,
  };
};

const parseCliArgs = (argv: readonly string[]) => {
  let baseRef = DEFAULT_BASE_REF;
  let commentOutPath = "";
  let githubOutputPath = "";
  let summaryOutPath = "";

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
    } else if (arg === "--summary-out" && next !== undefined) {
      summaryOutPath = next;
      index += 1;
    }
  }

  return { baseRef, commentOutPath, githubOutputPath, summaryOutPath };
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
  const changedFiles = collectChangedFilesFromGit(process.cwd(), cli.baseRef);
  const scope = computeDriftScope(changedFiles);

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

  const rendered = formatScopeChecklistComment(scope);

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
  process.stdout.write(
    `${JSON.stringify({
      changedAreas: scope.changedAreas,
      hasUntouchedCandidates: rendered.untouchedCount > 0,
      shouldRun: true,
      untouchedCount: rendered.untouchedCount,
    })}\n`
  );
}
