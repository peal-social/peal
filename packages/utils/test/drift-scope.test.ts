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

import { Schema } from "effect";

import {
  collectChangedFilesFromGit,
  computeDriftScope,
  DEFAULT_BASE_REF,
  DRIFT_RULES,
  formatGithubOutput,
  isIgnoredTestFile,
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

describe("DRIFT_RULES manifest integrity", () => {
  it("references only candidate files that exist in the repository", () => {
    const missing: string[] = [];

    for (const rule of DRIFT_RULES) {
      for (const candidate of rule.candidates) {
        if (!existsSync(path.join(repoRoot, candidate))) {
          missing.push(`${rule.area} -> ${candidate}`);
        }
      }
    }

    expect(missing).toStrictEqual([]);
  });
});

describe("computeDriftScope", () => {
  it("returns shouldRun=false for empty or unrelated PRs", () => {
    expect(computeDriftScope([])).toStrictEqual({
      candidateFiles: [],
      changedAreas: [],
      changedFiles: [],
      shouldRun: false,
    });

    expect(
      computeDriftScope([
        "README.md",
        "packages/app/src/main.ts",
        "packages/domain/src/Peal.model.ts",
        "packages/server/src/http/Router.ts",
        "packages/shared/src/PageCursor.ts",
        "packages/site/src/pages/blog/index.astro",
      ])
    ).toStrictEqual({
      candidateFiles: [],
      changedAreas: [],
      changedFiles: [
        "README.md",
        "packages/app/src/main.ts",
        "packages/domain/src/Peal.model.ts",
        "packages/server/src/http/Router.ts",
        "packages/shared/src/PageCursor.ts",
        "packages/site/src/pages/blog/index.astro",
      ],
      shouldRun: false,
    });
  });

  it("ignores pure test files (**/*.test.ts and **/*.tear.ts) even inside matched directories", () => {
    expect(isIgnoredTestFile("packages/cli/src/cli.test.ts")).toBe(true);
    expect(isIgnoredTestFile("packages/domain/test/Post.tear.ts")).toBe(true);
    expect(isIgnoredTestFile("root-check.test.ts")).toBe(true);
    expect(isIgnoredTestFile("root-model.tear.ts")).toBe(true);
    expect(isIgnoredTestFile("packages/cli/src/cli.ts")).toBe(false);

    const testOnly = computeDriftScope([
      "packages/cli/src/cli.test.ts",
      "packages/cli/src/commands/posts.tear.ts",
      "packages/domain/src/publishing/Post.command.test.ts",
      "packages/domain/src/access/WorkspaceMembers.view.tear.ts",
      "packages/utils/test/drift-scope.test.ts",
    ]);

    expect(testOnly.shouldRun).toBe(false);
    expect(testOnly.changedAreas).toStrictEqual([]);
    expect(testOnly.candidateFiles).toStrictEqual([]);
  });

  it("maps domain API, command, and view changes to MCP, SDK/API docs, and agent skill", () => {
    const expectedCandidates = [
      "packages/site/src/content/docs/mcp.mdx",
      "packages/site/src/content/docs/sdk-and-api.mdx",
      "packages/skills/skills/peal/SKILL.md",
    ];

    for (const file of [
      "packages/domain/src/Apis.api.ts",
      "packages/domain/src/publishing/Post.command.ts",
      "packages/domain/src/billing/WorkspaceEntitlements.view.ts",
    ]) {
      const result = computeDriftScope([file]);

      expect(result.shouldRun, file).toBe(true);
      expect(result.changedAreas, file).toStrictEqual(["domain-api"]);
      expect(result.candidateFiles, file).toStrictEqual(expectedCandidates);
    }
  });

  it("maps CLI source changes to SDK/API docs and agent skill", () => {
    const result = computeDriftScope([
      "packages/cli/src/cli.ts",
      "packages/cli/src/cli.test.ts",
    ]);

    expect(result).toStrictEqual({
      candidateFiles: [
        "packages/site/src/content/docs/sdk-and-api.mdx",
        "packages/skills/skills/peal/SKILL.md",
      ],
      changedAreas: ["cli"],
      changedFiles: ["packages/cli/src/cli.test.ts", "packages/cli/src/cli.ts"],
      shouldRun: true,
    });
  });

  it("maps pricing, platform, role, and post-text contract changes to platforms doc and pricing UI", () => {
    const expectedCandidates = [
      "packages/site/src/content/docs/platforms.mdx",
      "packages/site/src/lib/marketing-data.ts",
      "packages/site/src/pages/pricing.astro",
    ];

    for (const file of [
      "packages/shared/src/Platforms.ts",
      "packages/shared/src/Pricing.ts",
      "packages/shared/src/Roles.ts",
      "packages/shared/src/PostText.ts",
    ]) {
      const result = computeDriftScope([file]);

      expect(result.shouldRun, file).toBe(true);
      expect(result.changedAreas, file).toStrictEqual(["shared-contracts"]);
      expect(result.candidateFiles, file).toStrictEqual(expectedCandidates);
    }
  });

  it("maps self-hosting config and container files to SELF_HOST.md and self-hosting docs", () => {
    const expectedCandidates = [
      "SELF_HOST.md",
      "packages/site/src/content/docs/environment-variables.mdx",
      "packages/site/src/content/docs/self-hosting.mdx",
    ];

    for (const file of [
      "packages/server/src/config/ServerConfig.ts",
      "docker-compose.yaml",
      "Dockerfile",
    ]) {
      const result = computeDriftScope([file]);

      expect(result.shouldRun, file).toBe(true);
      expect(result.changedAreas, file).toStrictEqual(["self-hosting-config"]);
      expect(result.candidateFiles, file).toStrictEqual(expectedCandidates);
    }

    // Root-only patterns must not match nested files of the same basename.
    expect(computeDriftScope(["packages/server/Dockerfile"]).shouldRun).toBe(
      false
    );
  });

  it("maps OAuth scope descriptor changes to homepage, privacy policy, and platforms docs", () => {
    const result = computeDriftScope([
      "packages/server/src/http/oauth/descriptors.ts",
    ]);

    expect(result).toStrictEqual({
      candidateFiles: [
        "packages/site/src/content/docs/platforms.mdx",
        "packages/site/src/pages/index.astro",
        "packages/site/src/pages/legal/privacy-policy.astro",
      ],
      changedAreas: ["oauth-scopes"],
      changedFiles: ["packages/server/src/http/oauth/descriptors.ts"],
      shouldRun: true,
    });
  });

  it("maps OpenAPI contract changes and deduplicates candidates across multiple areas", () => {
    const result = computeDriftScope([
      "./packages/sdk/fern/openapi/openapi.json",
      "packages\\cli\\src\\bin.ts",
      "packages/domain/src/Apis.api.ts",
      "packages/cli/src/bin.ts",
    ]);

    expect(result).toStrictEqual({
      candidateFiles: [
        "packages/site/src/content/docs/mcp.mdx",
        "packages/site/src/content/docs/sdk-and-api.mdx",
        "packages/site/src/pages/index.astro",
        "packages/skills/skills/peal/SKILL.md",
      ],
      changedAreas: ["cli", "domain-api", "openapi"],
      changedFiles: [
        "packages/cli/src/bin.ts",
        "packages/domain/src/Apis.api.ts",
        "packages/sdk/fern/openapi/openapi.json",
      ],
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
    const noDrift = computeDriftScope(["README.md"]);

    expect(formatGithubOutput(noDrift)).toBe(
      "should_run=false\nchanged_areas=\ncandidate_files=\n"
    );

    const drift = computeDriftScope(["packages/shared/src/Pricing.ts"]);

    expect(formatGithubOutput(drift)).toBe(
      [
        "should_run=true",
        "changed_areas=shared-contracts",
        "candidate_files=packages/site/src/content/docs/platforms.mdx,packages/site/src/lib/marketing-data.ts,packages/site/src/pages/pricing.astro",
        "",
      ].join("\n")
    );

    const tempDir = mkdtempSync(path.join(os.tmpdir(), "peal-drift-out-"));

    try {
      const outputFile = path.join(tempDir, "github_output");

      writeFileSync(outputFile, "existing_key=keep_me\n", "utf-8");

      runDriftScope({
        files: ["packages/server/src/config/ServerConfig.ts"],
        githubOutputPath: outputFile,
      });

      const contents = readFileSync(outputFile, "utf-8");

      expect(contents).toBe(
        [
          "existing_key=keep_me",
          "should_run=true",
          "changed_areas=self-hosting-config",
          "candidate_files=SELF_HOST.md,packages/site/src/content/docs/environment-variables.mdx,packages/site/src/content/docs/self-hosting.mdx",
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
        candidateFiles: [
          "packages/site/src/content/docs/sdk-and-api.mdx",
          "packages/skills/skills/peal/SKILL.md",
        ],
        changedAreas: ["cli"],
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
      expect(scope.changedAreas).toStrictEqual(["shared-contracts"]);
      expect(scope.candidateFiles).toStrictEqual([
        "packages/site/src/content/docs/platforms.mdx",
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
