import { describe, expect, it } from "bun:test";

import {
  DRIFT_COMMENT_MARKER,
  formatDriftComment,
  parseDriftAuditOutput,
} from "../src/drift-audit-report.ts";

describe("drift-audit-report", () => {
  it("parses an agy --output-format json --json-schema structured_output envelope", () => {
    const envelope = JSON.stringify({
      conversation_id: "conv_synthetic_01",
      duration_seconds: 6.4,
      num_turns: 1,
      response: "ignored prose when structured_output is present",
      status: "SUCCESS",
      structured_output: {
        findings: [
          {
            codeChange: "Added --json flag to peal posts list",
            concreteFix:
              "Document --json in packages/site/src/content/docs/sdk-and-api.mdx",
            status: "Missing flag",
            targetFile: "packages/site/src/content/docs/sdk-and-api.mdx",
          },
        ],
        hasDrift: true,
        summary: "CLI flag missing from SDK & API reference.",
      },
    });

    const parsed = parseDriftAuditOutput(envelope);

    expect(parsed).toEqual({
      findings: [
        {
          codeChange: "Added --json flag to peal posts list",
          concreteFix:
            "Document --json in packages/site/src/content/docs/sdk-and-api.mdx",
          status: "Missing flag",
          targetFile: "packages/site/src/content/docs/sdk-and-api.mdx",
        },
      ],
      hasDrift: true,
      summary: "CLI flag missing from SDK & API reference.",
    });
  });

  it("parses a markdown-fenced JSON response envelope and direct JSON objects", () => {
    const fencedEnvelope = JSON.stringify({
      response: [
        "Audit complete:",
        "```json",
        JSON.stringify({
          findings: [],
          hasDrift: false,
          summary: "All docs synced.",
        }),
        "```",
      ].join("\n"),
    });

    expect(parseDriftAuditOutput(fencedEnvelope)).toEqual({
      findings: [],
      hasDrift: false,
      summary: "All docs synced.",
    });

    expect(
      parseDriftAuditOutput(
        JSON.stringify({ hasDrift: false, summary: "All docs synced." })
      )
    ).toEqual({
      findings: [],
      hasDrift: false,
      summary: "All docs synced.",
    });

    expect(parseDriftAuditOutput("")).toBeUndefined();
    expect(parseDriftAuditOutput("not json at all")).toBeUndefined();
    expect(
      parseDriftAuditOutput(JSON.stringify({ response: "plain prose" }))
    ).toBeUndefined();
  });

  it("formats a sticky PR comment starting with the drift marker and escaped 4-column table", () => {
    const comment = formatDriftComment({
      findings: [
        {
          codeChange: "Renamed env var A | B\nfor clarity",
          concreteFix: "Update table row in environment-variables.mdx",
          status: "Stale name",
          targetFile:
            "packages/site/src/content/docs/environment-variables.mdx",
        },
      ],
      hasDrift: true,
      summary: "1 env var drift finding.",
    });

    const lines = comment.trim().split("\n");
    expect(lines[0]).toBe(DRIFT_COMMENT_MARKER);
    expect(comment).toContain(
      "| Code change | Target file | Status | Concrete fix |"
    );
    expect(comment).toContain("Renamed env var A \\| B for clarity");
  });
});
