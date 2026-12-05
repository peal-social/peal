// Keeps the workspace `app-review-video` contributor skill truthful: valid
// frontmatter, Claude Code symlink, live relative links, and real repository
// file paths.
import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

const repoRoot = path.join(import.meta.dirname, "..");
const skillDir = path.join(repoRoot, ".agents", "skills", "app-review-video");
const skillEntry = path.join(skillDir, "SKILL.md");
const claudeLink = path.join(repoRoot, ".claude", "skills", "app-review-video");

const read = (file: string): string => readFileSync(file, "utf-8");

describe("app-review-video contributor skill", () => {
  it("has valid YAML frontmatter and stays concise (< 500 lines)", () => {
    const content = read(skillEntry);
    const frontmatter = /^---\n(?<body>[\s\S]*?)\n---\n/u.exec(content);

    expect(frontmatter).not.toBeNull();
    expect(frontmatter?.groups?.["body"]).toMatch(
      /^name:\s*app-review-video$/mu
    );
    expect(frontmatter?.groups?.["body"]).toMatch(/^description:/mu);
    expect(content.split("\n").length).toBeLessThan(500);
  });

  it("is linked for Claude Code discovery at .claude/skills/app-review-video", () => {
    expect(existsSync(claudeLink)).toBe(true);
    expect(realpathSync(claudeLink)).toBe(realpathSync(skillDir));
    expect(realpathSync(path.join(claudeLink, "SKILL.md"))).toBe(
      realpathSync(skillEntry)
    );
  });

  it("has only live relative Markdown links and real repository paths", () => {
    const content = read(skillEntry);
    const dir = path.dirname(skillEntry);

    for (const match of content.matchAll(
      /\[[^\]]+\]\((?<target>[^)#\s]+)(?:#[^)]*)?\)/gu
    )) {
      const target = match.groups?.["target"] ?? "";

      if (!target.startsWith("http://") && !target.startsWith("https://")) {
        expect(
          existsSync(path.resolve(dir, target)),
          `Broken link "${target}" in ${path.relative(repoRoot, skillEntry)}`
        ).toBe(true);
      }
    }

    for (const match of content.matchAll(
      /`(?<repoPath>packages\/[A-Za-z0-9_./-]+)`/gu
    )) {
      const repoPath = match.groups?.["repoPath"] ?? "";

      expect(
        existsSync(path.join(repoRoot, repoPath)),
        `Stale repo path "${repoPath}" in ${path.relative(repoRoot, skillEntry)}`
      ).toBe(true);
    }
  });
});
