import { describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { generatePrArtifacts } from "../src/generate-pr-artifacts.ts";

describe("GitHub Pull Request Artifacts generator", () => {
  it("generates a generic PR-driven Markdown assessment and self-contained embedded HTML tour", () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "peal-pr-artifacts-"));

    try {
      const output = generatePrArtifacts({
        outDir: tempDir,
        prTitle: "fix(infra): harden stacks, workflows, and SDK contracts",
      });

      const assessment = readFileSync(output.assessmentPath, "utf-8");
      const tourHtml = readFileSync(output.tourPath, "utf-8");

      expect(output.packages).toHaveLength(14);
      expect(output.endpoints.length).toBeGreaterThanOrEqual(52);
      expect(
        output.endpoints.some(
          (endpoint) =>
            endpoint.httpMethod === "GET" &&
            endpoint.path === "/v1/capabilities"
        )
      ).toBe(true);

      expect(assessment).toContain(
        "# Pull Request Assessment: fix(infra): harden stacks, workflows, and SDK contracts"
      );
      expect(assessment).toContain("## Diff Overview");
      expect(assessment).toContain("`packages/shared`");
      expect(assessment).toContain("`Apache-2.0`");
      expect(assessment).toContain("`AGPL-3.0-only`");
      expect(assessment).toContain("ApproveAdChange");

      // Must not hardcode one-off PR #1044 rewrite prose
      expect(assessment).not.toContain("clean-slate **Peal V2** rewrite");
      expect(tourHtml).not.toContain("shipped in this rewrite PR");

      // Embedded HTML artifacts run inside GitHub's sandboxed iframe and must stay 100% self-contained
      expect(tourHtml).toContain("<!doctype html>");
      expect(tourHtml).toContain(
        "Pull Request Review Tour: fix(infra): harden stacks, workflows, and SDK contracts"
      );
      expect(tourHtml).toContain("proposeChange");
      expect(tourHtml).not.toMatch(/<script[^>]+src=/iu);
      expect(tourHtml).not.toMatch(/<link[^>]+href=["']https?:\/\//iu);
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("counts and lists only PR branch commits when base branch has diverged ahead", () => {
    const repoDir = mkdtempSync(path.join(os.tmpdir(), "peal-pr-git-"));
    const outDir = path.join(repoDir, "out");

    const git = (args: readonly string[]) =>
      execFileSync("git", [...args], {
        cwd: repoDir,
        env: {
          ...process.env,
          GIT_AUTHOR_EMAIL: "ci@peal.example",
          GIT_AUTHOR_NAME: "Peal CI",
          GIT_COMMITTER_EMAIL: "ci@peal.example",
          GIT_COMMITTER_NAME: "Peal CI",
        },
        stdio: "ignore",
      });

    try {
      git(["init", "-b", "main"]);
      mkdirSync(path.join(repoDir, "packages/shared"), { recursive: true });
      mkdirSync(path.join(repoDir, "packages/sdk/fern/openapi"), {
        recursive: true,
      });
      writeFileSync(
        path.join(repoDir, "packages/shared/package.json"),
        JSON.stringify({
          description: "Shared",
          license: "Apache-2.0",
          name: "@peal/shared",
          version: "2.0.0",
        }),
        "utf-8"
      );
      writeFileSync(
        path.join(repoDir, "packages/sdk/fern/openapi/openapi.json"),
        JSON.stringify({ paths: {} }),
        "utf-8"
      );
      git(["add", "."]);
      git(["commit", "-m", "chore: initial base"]);

      // Diverge feature branch with 1 commit
      git(["checkout", "-b", "feat/pr-change"]);
      writeFileSync(path.join(repoDir, "feature.txt"), "hello\n", "utf-8");
      git(["add", "feature.txt"]);
      git(["commit", "-m", "feat: add pr change"]);

      // Advance main with 2 unrelated commits after branch-off
      git(["checkout", "main"]);
      writeFileSync(path.join(repoDir, "main-only-1.txt"), "a\n", "utf-8");
      git(["add", "main-only-1.txt"]);
      git(["commit", "-m", "chore: unrelated main commit 1"]);
      writeFileSync(path.join(repoDir, "main-only-2.txt"), "b\n", "utf-8");
      git(["add", "main-only-2.txt"]);
      git(["commit", "-m", "chore: unrelated main commit 2"]);

      git(["checkout", "feat/pr-change"]);

      const output = generatePrArtifacts({
        baseRef: "main",
        outDir,
        rootDir: repoDir,
      });

      expect(output.diff.commits).toBe(1);
      expect(output.diff.commitSubjects).toEqual(["feat: add pr change"]);
      expect(output.diff.changedFiles).toEqual(["feature.txt"]);
      expect(output.diff.prTitle).toBe("feat: add pr change");
    } finally {
      rmSync(repoDir, { force: true, recursive: true });
    }
  });
});
