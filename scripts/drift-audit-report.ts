#!/usr/bin/env bun

import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const DRIFT_COMMENT_MARKER = "<!-- peal-docs-drift -->";

export const DRIFT_AUDIT_JSON_SCHEMA = JSON.stringify({
  additionalProperties: false,
  properties: {
    findings: {
      items: {
        additionalProperties: false,
        properties: {
          codeChange: { type: "string" },
          concreteFix: { type: "string" },
          status: { type: "string" },
          targetFile: { type: "string" },
        },
        required: ["codeChange", "targetFile", "status", "concreteFix"],
        type: "object",
      },
      type: "array",
    },
    hasDrift: { type: "boolean" },
    summary: { type: "string" },
  },
  required: ["hasDrift", "summary", "findings"],
  type: "object",
});

export interface DriftFinding {
  readonly codeChange: string;
  readonly concreteFix: string;
  readonly status: string;
  readonly targetFile: string;
}

export interface DriftAuditReport {
  readonly findings: readonly DriftFinding[];
  readonly hasDrift: boolean;
  readonly summary: string;
}

const RawFindingSchema = Schema.Struct({
  codeChange: Schema.optional(Schema.String),
  concreteFix: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
  targetFile: Schema.optional(Schema.String),
});

const RawAuditPayloadSchema = Schema.Struct({
  findings: Schema.optional(Schema.Array(RawFindingSchema)),
  hasDrift: Schema.Boolean,
  summary: Schema.optional(Schema.String),
});

const AgyStructuredEnvelopeSchema = Schema.Struct({
  structured_output: RawAuditPayloadSchema,
});

const CliResponseEnvelopeSchema = Schema.Struct({
  response: Schema.String,
});

const decodeAuditJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(RawAuditPayloadSchema)
);

const decodeAgyStructuredJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(AgyStructuredEnvelopeSchema)
);

const decodeCliResponseJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(CliResponseEnvelopeSchema)
);

const stripMarkdownFences = (raw: string): string => {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*\n(?<body>[\s\S]*?)\n```$/iu.exec(trimmed);

  return fenced?.groups?.["body"]?.trim() ?? trimmed;
};

const extractBalancedJsonObject = (text: string): string | undefined => {
  const start = text.indexOf("{");

  if (start === -1) {
    return undefined;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const ch = text[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }

      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;

      if (depth === 0) {
        return text.slice(start, index + 1);
      }
    }
  }

  return undefined;
};

const normalizeAuditPayload = (
  payload: Schema.Schema.Type<typeof RawAuditPayloadSchema>
): DriftAuditReport => {
  const findings: DriftFinding[] = [];

  for (const entry of payload.findings ?? []) {
    const codeChange = (entry.codeChange ?? "").trim();
    const targetFile = (entry.targetFile ?? "").trim();
    const status = (entry.status ?? "").trim();
    const concreteFix = (entry.concreteFix ?? "").trim();

    if (
      codeChange.length === 0 &&
      targetFile.length === 0 &&
      concreteFix.length === 0
    ) {
      continue;
    }

    findings.push({
      codeChange:
        codeChange.length > 0 ? codeChange : "Contract or behavior update",
      concreteFix:
        concreteFix.length > 0
          ? concreteFix
          : "Update documentation to match code",
      status: status.length > 0 ? status : "Out of sync",
      targetFile:
        targetFile.length > 0 ? targetFile : "packages/site/src/content/docs/",
    });
  }

  const trimmedSummary = (payload.summary ?? "").trim();
  let defaultSummary = "No documentation or agent-skill drift detected.";

  if (payload.hasDrift) {
    defaultSummary = "Documentation or agent-skill drift detected.";
  }

  return {
    findings,
    hasDrift: payload.hasDrift,
    summary: trimmedSummary.length > 0 ? trimmedSummary : defaultSummary,
  };
};

const decodeAuditFromText = (text: string): DriftAuditReport | undefined => {
  const cleaned = stripMarkdownFences(text);
  const direct = decodeAuditJson(cleaned);

  if (Option.isSome(direct)) {
    return normalizeAuditPayload(direct.value);
  }

  const balanced = extractBalancedJsonObject(cleaned);

  if (balanced === undefined) {
    return undefined;
  }

  const fromBalanced = decodeAuditJson(balanced);

  return Option.isSome(fromBalanced)
    ? normalizeAuditPayload(fromBalanced.value)
    : undefined;
};

/**
 * Parses an `agy --output-format json --json-schema` envelope (`structured_output`),
 * a generic CLI `{ response: "..." }` envelope, or a raw audit JSON object.
 */
export const parseDriftAuditOutput = (
  rawOutput: string
): DriftAuditReport | undefined => {
  const trimmed = rawOutput.trim();

  if (trimmed.length === 0) {
    return undefined;
  }

  const agyStructured = decodeAgyStructuredJson(trimmed);

  if (Option.isSome(agyStructured)) {
    return normalizeAuditPayload(agyStructured.value.structured_output);
  }

  const responseEnvelope = decodeCliResponseJson(trimmed);

  if (Option.isSome(responseEnvelope)) {
    return decodeAuditFromText(responseEnvelope.value.response);
  }

  return decodeAuditFromText(trimmed);
};

const escapeTableCell = (value: string): string =>
  value
    .replaceAll("|", "\\|")
    .replaceAll(/\r?\n+/gu, " ")
    .trim();

/**
 * Renders the deterministic sticky PR comment body for detected drift.
 * Line 1 is always `<!-- peal-docs-drift -->`, followed by the required
 * 4-column Markdown table (`Code change | Target file | Status | Concrete fix`).
 */
export const formatDriftComment = (report: DriftAuditReport): string => {
  const rows: readonly DriftFinding[] =
    report.findings.length > 0
      ? report.findings
      : [
          {
            codeChange: report.summary,
            concreteFix:
              "Update affected docs or agent skill to match this PR.",
            status: "Drift detected",
            targetFile: "See PR diff",
          },
        ];

  const lines = [
    DRIFT_COMMENT_MARKER,
    "### Docs & Skills Drift Audit",
    "",
    report.summary,
    "",
    "| Code change | Target file | Status | Concrete fix |",
    "| --- | --- | --- | --- |",
    ...rows.map(
      (row) =>
        `| ${escapeTableCell(row.codeChange)} | ${escapeTableCell(row.targetFile)} | ${escapeTableCell(row.status)} | ${escapeTableCell(row.concreteFix)} |`
    ),
  ];

  return `${lines.join("\n")}\n`;
};

export const writeGithubOutputs = (
  githubOutputPath: string,
  values: readonly (readonly [string, string])[]
): void => {
  if (githubOutputPath.length === 0) {
    return;
  }

  const block = values
    .map(([key, value]) => {
      const sanitized = value.replaceAll(/\r?\n/gu, " ");

      return `${key}=${sanitized}`;
    })
    .join("\n");

  appendFileSync(githubOutputPath, `${block}\n`, "utf-8");
};

const parseCliArgs = (argv: readonly string[]) => {
  let inputPath = "";
  let commentOutPath = "";
  let githubOutputPath = "";

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];

    if (arg === "--input" && next !== undefined) {
      inputPath = next;
      index += 1;
    } else if (arg === "--comment-out" && next !== undefined) {
      commentOutPath = next;
      index += 1;
    } else if (arg === "--github-output" && next !== undefined) {
      githubOutputPath = next;
      index += 1;
    }
  }

  return { commentOutPath, githubOutputPath, inputPath };
};

if (import.meta.main) {
  const { commentOutPath, githubOutputPath, inputPath } = parseCliArgs(
    Bun.argv.slice(2)
  );

  const raw = inputPath.length > 0 ? readFileSync(inputPath, "utf-8") : "";
  const report = parseDriftAuditOutput(raw);

  if (report === undefined) {
    writeGithubOutputs(githubOutputPath, [
      ["parsed", "false"],
      ["has_drift", "false"],
      ["summary", "Drift audit returned no parseable JSON payload."],
    ]);
    process.stdout.write(
      `${JSON.stringify({ hasDrift: false, parsed: false })}\n`
    );
  } else {
    if (report.hasDrift && commentOutPath.length > 0) {
      writeFileSync(commentOutPath, formatDriftComment(report), "utf-8");
    }

    writeGithubOutputs(githubOutputPath, [
      ["parsed", "true"],
      ["has_drift", report.hasDrift ? "true" : "false"],
      ["summary", report.summary],
    ]);
    process.stdout.write(`${JSON.stringify({ ...report, parsed: true })}\n`);
  }
}
