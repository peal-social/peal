import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  DRIFT_CHECKLIST_MARKER,
  formatScopeChecklistComment,
  parseReviewedTrailers,
} from "../src/drift-checklist.ts";
import { DOCS_CONTENT_DIR } from "../src/drift-scope.ts";
import { REPO_ROOT } from "../src/lib/repo.ts";

const adsPage = `${DOCS_CONTENT_DIR}/guides/ads.mdx`;

const scope = {
  candidateFiles: ["SELF_HOST.md", adsPage],
  changedAreas: ["docs/guides/ads", "self-hosting"],
  changedFiles: ["Dockerfile", "SELF_HOST.md"],
  shouldRun: true,
};

describe("drift-checklist", () => {
  test("asks for the pages that were not updated", () => {
    const rendered = formatScopeChecklistComment(scope);

    expect(rendered.untouched).toStrictEqual([adsPage]);
    expect(rendered.body.startsWith(DRIFT_CHECKLIST_MARKER)).toBe(true);
    expect(rendered.body).toContain("| `SELF_HOST.md` | Updated |");
    expect(rendered.body).toContain("| `guides/ads` | **Needs a look** |");
    expect(rendered.body).toContain("Docs-Reviewed:");
  });

  test("accepts a reviewed page and shows the reason", () => {
    const rendered = formatScopeChecklistComment(
      scope,
      parseReviewedTrailers(["guides/ads: only log messages changed"])
    );

    expect(rendered.untouched).toStrictEqual([]);
    expect(rendered.body).toContain("Still true: only log messages changed");
  });

  test("reads several pages from one line, and ignores a line without a reason", () => {
    expect([
      ...parseReviewedTrailers([
        `guides/ads, ${DOCS_CONTENT_DIR}/platforms/x.mdx: same output`,
        "guides/media:",
        "guides/billing",
        "",
      ]),
    ]).toStrictEqual([
      ["guides/ads", "same output"],
      ["platforms/x", "same output"],
    ]);
  });

  test("--enforce fails until the page is updated or marked as reviewed", () => {
    const repo = mkdtempSync(path.join(os.tmpdir(), "peal-docs-impact-"));

    const git = (...args: readonly string[]): void => {
      execFileSync(
        "git",
        ["-c", "user.name=CI", "-c", "user.email=ci@peal.example", ...args],
        { cwd: repo, stdio: "ignore" }
      );
    };

    const enforce = (): number | null =>
      Bun.spawnSync(
        [
          "bun",
          path.join(REPO_ROOT, "packages/utils/src/drift-checklist.ts"),
          "--enforce",
          "--base-ref",
          "main",
        ],
        { cwd: repo, stderr: "pipe", stdout: "pipe" }
      ).exitCode;

    try {
      mkdirSync(path.join(repo, DOCS_CONTENT_DIR, "guides"), {
        recursive: true,
      });
      writeFileSync(
        path.join(repo, adsPage),
        "---\ntitle: Ads\nsources:\n  - ads.ts\n---\n\nText\n"
      );
      writeFileSync(path.join(repo, "ads.ts"), "1\n");
      git("init", "-b", "main");
      git("add", ".");
      git("commit", "-m", "start");
      git("checkout", "-b", "change");
      expect(enforce()).toBe(0);

      // Caught before the commit, and still caught after it.
      writeFileSync(path.join(repo, "ads.ts"), "2\n");
      expect(enforce()).toBe(1);
      git("commit", "-am", "change ads");
      expect(enforce()).toBe(1);

      git(
        "commit",
        "--allow-empty",
        "-m",
        "note\n\nDocs-Reviewed: guides/ads: same behaviour"
      );
      expect(enforce()).toBe(0);
    } finally {
      rmSync(repo, { force: true, recursive: true });
    }
  });
});
