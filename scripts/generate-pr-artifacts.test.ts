import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { generatePrArtifacts } from "./generate-pr-artifacts.ts";

describe("GitHub Pull Request Artifacts generator", () => {
  it("generates commit-tied Markdown assessment and self-contained embedded HTML tour", () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "peal-pr-artifacts-"));

    try {
      const output = generatePrArtifacts({ outDir: tempDir });
      const assessment = readFileSync(output.assessmentPath, "utf-8");
      const tourHtml = readFileSync(output.tourPath, "utf-8");

      expect(output.packages).toHaveLength(11);
      expect(output.endpoints).toHaveLength(55);

      expect(assessment).toContain("# Peal V2 Pull Request Assessment");
      expect(assessment).toContain("`packages/shared`");
      expect(assessment).toContain("`Apache-2.0`");
      expect(assessment).toContain("`AGPL-3.0-only`");
      expect(assessment).toContain("ApproveAdChange");

      // Embedded HTML artifacts run inside GitHub's sandboxed iframe and must stay 100% self-contained
      expect(tourHtml).toContain("<!doctype html>");
      expect(tourHtml).toContain("Peal V2 Pull Request Review Tour");
      expect(tourHtml).toContain("proposeChange");
      expect(tourHtml).not.toMatch(/<script[^>]+src=/iu);
      expect(tourHtml).not.toMatch(/<link[^>]+href=["']https?:\/\//iu);
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });
});
