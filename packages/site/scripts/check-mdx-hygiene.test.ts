import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  checkMdxHygiene,
  checkMdxSource,
  maskInlineCodeSpans,
} from "./check-mdx-hygiene.ts";

describe("check-mdx-hygiene", () => {
  it("masks single-backtick and multi-backtick inline code spans accurately", () => {
    expect(maskInlineCodeSpans("Use `<workspace_id>` here")).not.toContain(
      "<workspace_id>"
    );
    expect(
      maskInlineCodeSpans("Double `` `<token>` `` keeps prose <raw>")
    ).toContain("<raw>");
    expect(
      maskInlineCodeSpans("Double `` `<token>` `` keeps prose <raw>")
    ).not.toContain("<token>");
  });

  it("allows standard HTML, PascalCase MDX components, code fences, inline code, and comments while flagging raw lowercase placeholders", () => {
    const cleanSource = [
      "---",
      'title: "Clean Doc"',
      'description: "All placeholders escaped."',
      "---",
      "",
      'import Callout from "../../components/primitives/callout.astro";',
      "",
      "{/* TODO inside comment is ignored by prose check? Wait — comments are stripped */}",
      "",
      'Pass `<workspace_id>` inside inline code, and use <strong>HTML</strong> or <Callout tone="ai">notes</Callout>.',
      "",
      "```bash",
      "curl https://api.peal.social/<workspace_id>/posts # TODO",
      "```",
    ].join("\n");

    expect(
      checkMdxSource({
        file: "docs/clean.mdx",
        isBlogPost: false,
        knownAuthors: new Set(["peal-team"]),
        source: cleanSource,
      })
    ).toStrictEqual([]);

    const dirtySource = [
      "---",
      'title: "Dirty Doc"',
      'description: "Has raw tag and TODO"',
      "---",
      "",
      "Send a request to /v1/<workspace_id>/posts soon.",
      "",
      "More details TBD.",
    ].join("\n");

    const violations = checkMdxSource({
      file: "docs/dirty.mdx",
      isBlogPost: false,
      knownAuthors: new Set(["peal-team"]),
      source: dirtySource,
    });

    const summary = violations.map(({ file, line, rule }) => ({
      file,
      line,
      rule,
    }));

    expect(summary).toContainEqual({
      file: "docs/dirty.mdx",
      line: 3,
      rule: "unfinished-placeholder",
    });
    expect(summary).toContainEqual({
      file: "docs/dirty.mdx",
      line: 6,
      rule: "raw-placeholder-tag",
    });
    expect(summary).toContainEqual({
      file: "docs/dirty.mdx",
      line: 8,
      rule: "unfinished-placeholder",
    });
  });

  it("validates blog authors from both authors.json and authors/ directory, checks visual enum, and allows TBD in drafts", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "peal-mdx-hygiene-"));

    try {
      mkdirSync(path.join(tempDir, "blog"), { recursive: true });
      mkdirSync(path.join(tempDir, "authors"), { recursive: true });

      writeFileSync(
        path.join(tempDir, "authors.json"),
        JSON.stringify({
          "peal-team": { id: "peal-team", name: "Peal Engineering" },
        }),
        "utf-8"
      );
      writeFileSync(
        path.join(tempDir, "authors/ada.json"),
        JSON.stringify({ id: "ada", name: "Ada" }),
        "utf-8"
      );

      // Valid published post referencing both authors.json and authors/
      writeFileSync(
        path.join(tempDir, "blog/valid.mdx"),
        [
          "---",
          'title: "Valid Post"',
          "authors:",
          "  - peal-team",
          "  - ada",
          'visual: "ads"',
          "---",
          "",
          "Ready for publication.",
        ].join("\n"),
        "utf-8"
      );

      // Draft post with TODO is allowed (unpublished), author & visual still valid
      writeFileSync(
        path.join(tempDir, "blog/draft-post.mdx"),
        [
          "---",
          'title: "Draft Post"',
          "draft: true",
          "authors:",
          "  - peal-team",
          'visual: "mcp"',
          "---",
          "",
          "FIXME finish benchmark numbers before shipping.",
        ].join("\n"),
        "utf-8"
      );

      // Broken published post: unknown author, invalid visual, raw placeholder tag, FIXME
      writeFileSync(
        path.join(tempDir, "blog/invalid.mdx"),
        [
          "---",
          'title: "Broken Post"',
          "authors:",
          "  - ghost-author",
          'visual: "not-a-real-visual"',
          "---",
          "",
          "Configure <secret_key> here. FIXME before launch.",
        ].join("\n"),
        "utf-8"
      );

      const result = await checkMdxHygiene({ contentDir: tempDir });

      expect(result.knownAuthors).toStrictEqual(["ada", "peal-team"]);
      expect(result.checkedFiles).toBe(3);

      const summary = result.violations.map(({ file, rule }) => ({
        file,
        rule,
      }));

      expect(summary).toContainEqual({
        file: "blog/invalid.mdx",
        rule: "unknown-author",
      });
      expect(summary).toContainEqual({
        file: "blog/invalid.mdx",
        rule: "invalid-visual",
      });
      expect(summary).toContainEqual({
        file: "blog/invalid.mdx",
        rule: "raw-placeholder-tag",
      });
      expect(summary).toContainEqual({
        file: "blog/invalid.mdx",
        rule: "unfinished-placeholder",
      });
      expect(
        result.violations.some((item) => item.file === "blog/draft-post.mdx")
      ).toBe(false);
      expect(
        result.violations.some((item) => item.file === "blog/valid.mdx")
      ).toBe(false);
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("masks JSX template literals linearly without backtracking on repeated escaped characters", () => {
    const withCodeProp = [
      "---",
      'title: "Code Prop"',
      "---",
      "",
      "const snippet = `echo \\`<workspace_id>\\``;",
      "",
      "Pass <CodeBlock code={`curl https://api.peal.social/<workspace_id> # TODO \\`escaped\\``} /> cleanly.",
    ].join("\n");

    expect(
      checkMdxSource({
        file: "docs/code-prop.mdx",
        isBlogPost: false,
        knownAuthors: new Set(["peal-team"]),
        source: withCodeProp,
      })
    ).toStrictEqual([]);

    // Adversarial unclosed template literal that previously triggered exponential ReDoS
    const adversarial = `---\ntitle: "ReDoS"\n---\n\ncode:\`${"\\_".repeat(20_000)}\n`;
    const startedAt = performance.now();

    const result = checkMdxSource({
      file: "docs/redos.mdx",
      isBlogPost: false,
      knownAuthors: new Set(["peal-team"]),
      source: adversarial,
    });

    const elapsedMs = performance.now() - startedAt;

    expect(result).toStrictEqual([]);
    expect(elapsedMs).toBeLessThan(1000);
  });

  it("passes cleanly across all real MDX files in packages/site/src/content", async () => {
    const result = await checkMdxHygiene();

    expect(result.violations).toStrictEqual([]);
    expect(result.checkedFiles).toBeGreaterThanOrEqual(8);
    expect(result.knownAuthors).toContain("peal-team");
  });
});
