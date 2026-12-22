import { describe, expect, it } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { Glob } from "bun";
import { Schema } from "effect";

import {
  collectChangedFilesFromGit,
  computeDriftScope,
  DEFAULT_BASE_REF,
  DOCS_CONTENT_DIR,
  DRIFT_RULES,
  formatGithubOutput,
  isIgnoredTestFile,
  loadDocsPageRules,
  loadDriftRules,
  parseCliArgs,
  runDriftScope,
} from "../src/drift-scope.ts";
import { REPO_ROOT } from "../src/lib/repo.ts";

const repoRoot = REPO_ROOT;

const DriftScopeOutputSchema = Schema.Struct({
  candidateFiles: Schema.Array(Schema.String),
  changedAreas: Schema.Array(Schema.String),
  changedFiles: Schema.Array(Schema.String),
  shouldRun: Schema.Boolean,
});

const decodeDriftScopeJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(DriftScopeOutputSchema)
);

const rules = loadDriftRules(repoRoot);
const docsDir = path.join(repoRoot, DOCS_CONTENT_DIR);

describe("drift rules", () => {
  it("names only candidates that exist and patterns that match a file", () => {
    const missing = rules.flatMap((rule) =>
      rule.candidates
        .filter((candidate) => !existsSync(path.join(repoRoot, candidate)))
        .map((candidate) => `${rule.area} -> ${candidate}`)
    );

    // A renamed source file would otherwise leave its page unwatched without a sound.
    const unmatched = rules.flatMap((rule) =>
      rule.patterns
        .filter(
          (pattern) =>
            [...new Glob(pattern).scanSync({ cwd: repoRoot, dot: true })]
              .length === 0
        )
        .map((pattern) => `${rule.area} -> ${pattern}`)
    );

    expect(missing).toStrictEqual([]);
    expect(unmatched).toStrictEqual([]);
  });

  it("has one rule for every docs page", () => {
    const pages = [...new Glob("**/*.mdx").scanSync(docsDir)].toSorted();

    expect(
      loadDocsPageRules(repoRoot).map((rule) => rule.candidates[0])
    ).toStrictEqual(pages.map((page) => `${DOCS_CONTENT_DIR}/${page}`));
  });

  it("rejects a page that doesn't declare its sources", () => {
    const rootDir = mkdtempSync(path.join(os.tmpdir(), "peal-docs-rules-"));

    try {
      mkdirSync(path.join(rootDir, DOCS_CONTENT_DIR), { recursive: true });
      writeFileSync(
        path.join(rootDir, DOCS_CONTENT_DIR, "new-page.mdx"),
        "---\ntitle: New page\n---\n\nHello\n",
        "utf-8"
      );

      expect(() => loadDocsPageRules(rootDir)).toThrow(
        "new-page.mdx needs a `sources` list"
      );
    } finally {
      rmSync(rootDir, { force: true, recursive: true });
    }
  });
});

describe("computeDriftScope", () => {
  it("returns shouldRun=false for empty or unrelated changes", () => {
    expect(computeDriftScope([], rules)).toStrictEqual({
      candidateFiles: [],
      changedAreas: [],
      changedFiles: [],
      shouldRun: false,
    });

    expect(
      computeDriftScope(
        ["README.md", "packages/site/src/pages/blog/index.astro"],
        rules
      ).shouldRun
    ).toBe(false);
  });

  it("ignores test files even when a pattern matches them", () => {
    expect(isIgnoredTestFile("packages/cli/src/cli.test.ts")).toBe(true);
    expect(isIgnoredTestFile("packages/domain/test/Post.tear.ts")).toBe(true);
    expect(isIgnoredTestFile("packages/cli/src/cli.ts")).toBe(false);

    expect(
      computeDriftScope(["packages/cli/src/cli.test.ts"], rules).shouldRun
    ).toBe(false);
  });

  it("finds the pages behind changes that once left the docs wrong", () => {
    for (const [file, page] of [
      [
        "packages/domain/src/ads/AdChangeWebhooks.policy.ts",
        "developers/webhooks",
      ],
      [
        "packages/app/src/features/composer/ComposerView.ts",
        "guides/write-and-schedule",
      ],
      ["packages/server/src/http/oauth/descriptors.ts", "platforms/youtube"],
      [
        "packages/server/src/workers/MetricsSyncWorker.ts",
        "developers/sync-analytics",
      ],
    ] as const) {
      expect(computeDriftScope([file], rules).candidateFiles, file).toContain(
        `${DOCS_CONTENT_DIR}/${page}.mdx`
      );
    }
  });

  it("normalizes paths and lists each page once", () => {
    const rule = {
      area: "docs/example",
      candidates: ["example.mdx"],
      patterns: ["src/*.ts"],
    };

    expect(
      computeDriftScope(["./src/a.ts", "src\\b.ts", "src/b.ts"], [rule])
    ).toStrictEqual({
      candidateFiles: ["example.mdx"],
      changedAreas: ["docs/example"],
      changedFiles: ["src/a.ts", "src/b.ts"],
      shouldRun: true,
    });
  });
});

describe("parseCliArgs and GitHub Actions output formatting", () => {
  it("parses defaults, split flags, equals flags, lone -- separators, and empty --files", () => {
    expect(parseCliArgs([])).toStrictEqual({
      baseRef: DEFAULT_BASE_REF,
      files: undefined,
      githubOutputPath: undefined,
    });

    expect(
      parseCliArgs([
        "--",
        "--base-ref",
        "origin/release",
        "--files",
        "Dockerfile, packages/shared/src/Pricing.ts",
        "--github-output",
        "/tmp/gh-out.txt",
      ])
    ).toStrictEqual({
      baseRef: "origin/release",
      files: ["Dockerfile", "packages/shared/src/Pricing.ts"],
      githubOutputPath: "/tmp/gh-out.txt",
    });

    expect(
      parseCliArgs(["--base-ref=HEAD", "--files=", "--github-output="])
    ).toStrictEqual({
      baseRef: "HEAD",
      files: [],
      githubOutputPath: undefined,
    });

    expect(() => parseCliArgs(["--unknown-flag"])).toThrow(
      "Unknown CLI argument"
    );
    expect(() => parseCliArgs(["--base-ref"])).toThrow(
      "Missing value for CLI flag --base-ref"
    );
  });

  it("formats and appends GitHub Actions output lines without clobbering existing entries", () => {
    const noDrift = computeDriftScope(["README.md"], []);

    expect(formatGithubOutput(noDrift)).toBe(
      "should_run=false\nchanged_areas=\ncandidate_files=\n"
    );

    const drift = computeDriftScope(
      ["packages/shared/src/Pricing.ts"],
      DRIFT_RULES
    );

    expect(formatGithubOutput(drift)).toBe(
      [
        "should_run=true",
        "changed_areas=pricing",
        "candidate_files=packages/site/src/lib/marketing-data.ts,packages/site/src/pages/pricing.astro",
        "",
      ].join("\n")
    );

    const tempDir = mkdtempSync(path.join(os.tmpdir(), "peal-drift-out-"));

    try {
      const outputFile = path.join(tempDir, "github_output");

      writeFileSync(outputFile, "existing_key=keep_me\n", "utf-8");

      runDriftScope({
        files: ["Dockerfile"],
        githubOutputPath: outputFile,
        rootDir: tempDir,
      });

      const contents = readFileSync(outputFile, "utf-8");

      expect(contents).toBe(
        [
          "existing_key=keep_me",
          "should_run=true",
          "changed_areas=self-hosting",
          "candidate_files=SELF_HOST.md",
          "",
        ].join("\n")
      );
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("prints structured JSON to stdout and exits 0 when invoked as a CLI script", () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "peal-drift-cli-"));

    try {
      const outputFile = path.join(tempDir, "github_output");

      const proc = Bun.spawnSync(
        [
          "bun",
          path.join(repoRoot, "packages/utils/src/drift-scope.ts"),
          "--files",
          "packages/cli/src/cli.ts,packages/cli/src/cli.test.ts",
          "--github-output",
          outputFile,
        ],
        {
          cwd: repoRoot,
          stderr: "pipe",
          stdout: "pipe",
        }
      );

      expect(proc.exitCode).toBe(0);

      const parsed = decodeDriftScopeJson(
        new TextDecoder().decode(proc.stdout)
      );

      expect(parsed).toStrictEqual({
        candidateFiles: ["packages/site/src/content/docs/developers/cli.mdx"],
        changedAreas: ["docs/developers/cli"],
        changedFiles: [
          "packages/cli/src/cli.test.ts",
          "packages/cli/src/cli.ts",
        ],
        shouldRun: true,
      });

      expect(readFileSync(outputFile, "utf-8")).toContain("should_run=true\n");
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });
});

describe("collectChangedFilesFromGit", () => {
  it("computes three-dot PR diffs while ignoring unrelated commits on a diverged base branch", () => {
    const repoDir = mkdtempSync(path.join(os.tmpdir(), "peal-drift-git-"));

    const git = (args: readonly string[]): void => {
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
    };

    try {
      git(["init", "-b", "main"]);
      mkdirSync(path.join(repoDir, "packages/shared/src"), { recursive: true });
      writeFileSync(
        path.join(repoDir, "packages/shared/src/Pricing.ts"),
        "export const tierCount = 5;\n",
        "utf-8"
      );
      writeFileSync(
        path.join(repoDir, "Dockerfile"),
        "FROM oven/bun\n",
        "utf-8"
      );
      git(["add", "."]);
      git(["commit", "-m", "chore: initial"]);

      // Feature branch modifies Pricing.ts only.
      git(["checkout", "-b", "feat/pricing-update"]);
      writeFileSync(
        path.join(repoDir, "packages/shared/src/Pricing.ts"),
        "export const tierCount = 6;\n",
        "utf-8"
      );
      git(["add", "packages/shared/src/Pricing.ts"]);
      git(["commit", "-m", "feat: update pricing"]);

      // Base branch advances with an unrelated Dockerfile change.
      git(["checkout", "main"]);
      writeFileSync(
        path.join(repoDir, "Dockerfile"),
        "FROM oven/bun:1.4.5\n",
        "utf-8"
      );
      git(["add", "Dockerfile"]);
      git(["commit", "-m", "chore: main dockerfile bump"]);

      git(["checkout", "feat/pricing-update"]);

      const changed = collectChangedFilesFromGit(repoDir, "main");
      const scope = runDriftScope({ baseRef: "main", rootDir: repoDir });

      expect(changed).toStrictEqual(["packages/shared/src/Pricing.ts"]);
      expect(scope.shouldRun).toBe(true);
      expect(scope.changedAreas).toStrictEqual(["pricing"]);
      expect(scope.candidateFiles).toStrictEqual([
        "packages/site/src/lib/marketing-data.ts",
        "packages/site/src/pages/pricing.astro",
      ]);

      expect(() => collectChangedFilesFromGit(repoDir, "--flag")).toThrow(
        "Invalid base ref"
      );
    } finally {
      rmSync(repoDir, { force: true, recursive: true });
    }
  });
});
