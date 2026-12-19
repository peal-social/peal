import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  checkDocsSnippets,
  extractFencedSnippets,
  validatePythonSnippet,
  validateTypeScriptSnippet,
} from "./check-docs-snippets.ts";

describe("check-docs-snippets", () => {
  it("extracts ts/typescript and python fences with accurate line numbers and respects opt-out markers", () => {
    const mdx = [
      "---",
      "title: Example",
      "---",
      "",
      "```bash",
      "echo ignored",
      "```",
      "",
      "```ts",
      "const ok: number = 1;",
      "```",
      "",
      "```typescript no-check",
      "const broken = ;",
      "```",
      "",
      "```python pseudo",
      "def broken(",
      "```",
      "",
      "```python",
      "x = 1",
      "```",
    ].join("\n");

    const snippets = extractFencedSnippets(mdx, "docs/example.mdx");

    expect(snippets).toHaveLength(4);
    expect(snippets[0]).toMatchObject({
      lang: "typescript",
      skipped: false,
      startLine: 10,
    });
    expect(snippets[1]).toMatchObject({
      lang: "typescript",
      skipped: true,
      startLine: 14,
    });
    expect(snippets[2]).toMatchObject({
      lang: "python",
      skipped: true,
      startLine: 18,
    });
    expect(snippets[3]).toMatchObject({
      lang: "python",
      skipped: false,
      startLine: 22,
    });
  });

  it("validates TypeScript syntax and catches AbortController/PealClient ordering and snake_case option bugs", () => {
    const valid = validateTypeScriptSnippet({
      code: [
        'import { PealClient } from "@peal-social/sdk";',
        "const controller = new AbortController();",
        "const peal = new PealClient({ maxRetries: 2 });",
        'await peal.posts.get("ws_northstar", { abortSignal: controller.signal });',
      ].join("\n"),
      file: "docs/sdk.mdx",
      info: "ts",
      lang: "typescript",
      skipped: false,
      startLine: 10,
    });

    expect(valid).toStrictEqual([]);

    const syntaxError = validateTypeScriptSnippet({
      code: "const broken: string = ;",
      file: "docs/sdk.mdx",
      info: "ts",
      lang: "typescript",
      skipped: false,
      startLine: 20,
    });

    expect(syntaxError).toHaveLength(1);
    expect(syntaxError[0]?.file).toBe("docs/sdk.mdx");
    expect(syntaxError[0]?.line).toBe(20);
    expect(syntaxError[0]?.rule).toBe("ts-syntax");

    const orderingBug = validateTypeScriptSnippet({
      code: [
        "const peal = new PealClient({ max_retries: 2 });",
        'await peal.posts.get("ws_northstar", { abortSignal: controller.signal });',
        "const controller = new AbortController();",
      ].join("\n"),
      file: "docs/sdk.mdx",
      info: "ts",
      lang: "typescript",
      skipped: false,
      startLine: 30,
    });

    const orderingRules = orderingBug.map((item) => item.rule);

    expect(orderingRules).toContain("ts-abort-controller-order");
    expect(orderingRules).toContain("ts-peal-client-options");

    const clientOrderBug = validateTypeScriptSnippet({
      code: [
        'await peal.posts.get("ws_northstar");',
        "const peal = new PealClient({});",
      ].join("\n"),
      file: "docs/sdk.mdx",
      info: "ts",
      lang: "typescript",
      skipped: false,
      startLine: 40,
    });

    expect(clientOrderBug.map((item) => item.rule)).toStrictEqual([
      "ts-peal-client-order",
    ]);
  });

  it("validates Python syntax, indentation (with or without python3), and snake_case Peal SDK keys", async () => {
    const valid = await validatePythonSnippet({
      code: [
        "from peal_social import AsyncPeal",
        "",
        "async def propose_budget() -> None:",
        "    client = AsyncPeal()",
        "    await client.ads.propose_change(",
        "        input={",
        '            "workspace_id": "ws_northstar",',
        '            "kind": "updateBudget",',
        '            "proposed_daily_budget_cents": 12000,',
        "        }",
        "    )",
      ].join("\n"),
      file: "docs/sdk.mdx",
      info: "python",
      lang: "python",
      skipped: false,
      startLine: 10,
    });

    expect(valid).toStrictEqual([]);

    const badKeysAndIndent = await validatePythonSnippet(
      {
        code: [
          "from peal_social import AsyncPeal",
          "async def propose_budget() -> None:",
          "client = AsyncPeal()",
          'await client.ads.proposeChange(input={"workspaceId": "ws_northstar"})',
        ].join("\n"),
        file: "docs/sdk.mdx",
        info: "python",
        lang: "python",
        skipped: false,
        startLine: 50,
      },
      null
    );

    const pyBadRules = badKeysAndIndent.map((item) => item.rule);

    expect(pyBadRules).toContain("py-indentation");
    expect(pyBadRules).toContain("py-sdk-snake-case");

    if (Bun.which("python3") !== null) {
      const pySyntaxFail = await validatePythonSnippet({
        code: "def broken_func(\n    return 1",
        file: "docs/sdk.mdx",
        info: "python",
        lang: "python",
        skipped: false,
        startLine: 70,
      });

      expect(pySyntaxFail).toHaveLength(1);
      expect(pySyntaxFail[0]?.file).toBe("docs/sdk.mdx");
      expect(pySyntaxFail[0]?.rule).toBe("py-syntax");
    }
  });

  it("scans docs, blog, and changelog directories and skips opted-out blocks", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "peal-docs-snippets-"));

    try {
      mkdirSync(path.join(tempDir, "docs"), { recursive: true });
      mkdirSync(path.join(tempDir, "blog"), { recursive: true });
      writeFileSync(
        path.join(tempDir, "docs/ok.mdx"),
        [
          "```ts",
          "const answer: number = 42;",
          "```",
          "",
          "```ts no-check",
          "not valid ts {{{",
          "```",
          "",
          "```python pseudo",
          "def incomplete(",
          "```",
        ].join("\n"),
        "utf-8"
      );
      writeFileSync(
        path.join(tempDir, "blog/post.mdx"),
        [
          "```python",
          "def greet(name: str) -> str:",
          "    return name",
          "```",
        ].join("\n"),
        "utf-8"
      );

      const result = await checkDocsSnippets({ contentDir: tempDir });

      expect(result.violations).toStrictEqual([]);
      expect(result.checkedFiles).toBe(2);
      expect(result.checkedSnippets).toBe(2);
      expect(result.skippedSnippets).toBe(2);
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("passes cleanly across all real MDX files in packages/site/src/content", async () => {
    const result = await checkDocsSnippets();

    expect(result.violations).toStrictEqual([]);
    expect(result.checkedSnippets).toBeGreaterThanOrEqual(2);
  });
});
