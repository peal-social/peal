// Keeps the workspace `peal-obs` contributor skill truthful: valid frontmatter,
// Claude Code symlink, live relative links, real repository file paths, and full
// coverage of every metric referenced by `peal-stacks-telemetry` monitors.
import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

const repoRoot = path.join(import.meta.dirname, "..");
const skillDir = path.join(repoRoot, ".agents", "skills", "peal-obs");
const skillEntry = path.join(skillDir, "SKILL.md");
const claudeLink = path.join(repoRoot, ".claude", "skills", "peal-obs");

const read = (file: string): string => readFileSync(file, "utf-8");

const skillFiles = (): readonly string[] => {
  const refsDir = path.join(skillDir, "references");

  const refs = readdirSync(refsDir)
    .filter((name) => name.endsWith(".md"))
    .toSorted()
    .map((name) => path.join(refsDir, name));

  return [skillEntry, ...refs];
};

describe.skipIf(!existsSync(skillEntry))("peal-obs contributor skill", () => {
  it("has valid YAML frontmatter and stays concise (< 500 lines)", () => {
    const content = read(skillEntry);
    const frontmatter = /^---\n(?<body>[\s\S]*?)\n---\n/u.exec(content);

    expect(frontmatter).not.toBeNull();
    expect(frontmatter?.groups?.["body"]).toMatch(/^name:\s*peal-obs$/mu);
    expect(frontmatter?.groups?.["body"]).toMatch(/^description:/mu);
    expect(content.split("\n").length).toBeLessThan(500);
  });

  it("is linked for Claude Code discovery at .claude/skills/peal-obs", () => {
    expect(existsSync(claudeLink)).toBe(true);
    expect(realpathSync(claudeLink)).toBe(realpathSync(skillDir));
    expect(realpathSync(path.join(claudeLink, "SKILL.md"))).toBe(
      realpathSync(skillEntry)
    );
  });

  it("has only live relative Markdown links and real repository paths", () => {
    for (const file of skillFiles()) {
      const content = read(file);
      const dir = path.dirname(file);

      for (const match of content.matchAll(
        /\[[^\]]+\]\((?<target>[^)#\s]+)(?:#[^)]*)?\)/gu
      )) {
        const target = match.groups?.["target"] ?? "";

        if (!target.startsWith("http://") && !target.startsWith("https://")) {
          expect(
            existsSync(path.resolve(dir, target)),
            `Broken link "${target}" in ${path.relative(repoRoot, file)}`
          ).toBe(true);
        }
      }

      for (const match of content.matchAll(
        /`(?<repoPath>packages\/[A-Za-z0-9_./-]+)`/gu
      )) {
        const repoPath = match.groups?.["repoPath"] ?? "";

        expect(
          existsSync(path.join(repoRoot, repoPath)),
          `Stale repo path "${repoPath}" in ${path.relative(repoRoot, file)}`
        ).toBe(true);
      }
    }
  });

  it("documents every metric referenced by Telemetry stack monitors", () => {
    const monitors = read(
      path.join(repoRoot, "packages/peal-stacks/telemetry/src/Monitors.ts")
    );

    const allSkillText = skillFiles().map(read).join("\n");

    const monitoredMetrics = new Set(
      [...monitors.matchAll(/metric\("(?<name>[^"]+)"\)/gu)].map(
        (match) => match.groups?.["name"] ?? ""
      )
    );

    expect(monitoredMetrics.size).toBeGreaterThan(0);

    for (const metric of monitoredMetrics) {
      expect(
        allSkillText.includes(metric),
        `Monitored metric "${metric}" is missing from .agents/skills/peal-obs`
      ).toBe(true);
    }
  });
});
