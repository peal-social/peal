import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import type { HighlightedToken, PealCodeLang, PealCodeSurface } from "../src/app/PealCodeBlock.ts";
import { pealCodeBlock, tokenizeCode } from "../src/app/PealCodeBlock.ts";

const mcpEndpointUrl = "https://api.peal.social/api/mcp";

const claudeSnippet = `{
  "mcpServers": {
    "peal": {
      "type": "http",
      "url": "${mcpEndpointUrl}"
    }
  }
}`;

const codexSnippet = `[mcp_servers.peal]
url = "${mcpEndpointUrl}"
bearer_token_env_var = "PEAL_API_KEY"`;

const curlSnippet = `curl -X POST ${mcpEndpointUrl} \\
  -H "Authorization: Bearer $PEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`;

const joinTokens = (lines: readonly (readonly HighlightedToken[])[]): string =>
  lines.map((line) => line.map((token) => token.content).join("")).join("\n");

const findToken = (
  lines: readonly (readonly HighlightedToken[])[],
  content: string,
): HighlightedToken | undefined => lines.flat().find((token) => token.content === content);

const CodeMessage = UiSchema.TaggedEnum({
  Noop: {},
});

const renderCodeBlock = (code: string, lang: PealCodeLang, surface: PealCodeSurface) => {
  const CodeHarness = Html.component({
    message: CodeMessage,
    model: Schema.Null,
    name: "CodeBlockHarness",
  }).make({
    init: () => null,
    update: {
      Noop: () => null,
    },
    view: (h) => pealCodeBlock(h, { code, lang, surface }),
  });

  return HtmlServer.renderToHtml(CodeHarness, {});
};

describe("@peal/ui pealCodeBlock lightweight tokenizer", () => {
  it("preserves the exact input string across all languages and malformed edge cases", () => {
    const cases: readonly (readonly [lang: PealCodeLang, code: string])[] = [
      ["json", claudeSnippet],
      ["json", '{"count":42,"delta":-3.5e+2,"ok":true,"fail":false,"meta":null}'],
      ["json", '{"escaped":"line1 \\"quoted\\" \\\\ end"}'],
      ["json", '{"unclosed":"still open true 123'],
      ["json", '{"trailingEscape":"abc\\'],
      ["json", "{invalid: unquoted, 123abc, [}"],
      ["json", ""],
      ["json", "\n\n"],
      ["toml", codexSnippet],
      [
        "toml",
        "# header\n[mcp_servers.peal] # inline\nretries = 3\nenabled = true\nraw = 'literal'\n\"unclosed",
      ],
      ["toml", "bare_value\n# comment only\n[]\n[section]"],
      ["toml", ""],
      ["bash", curlSnippet],
      ["bash", 'echo "hello $PEAL_API_KEY and ${WORKSPACE_ID}" # comment\n  --flag=1 "unclosed\\'],
      ["bash", "curl 'unclosed single\nfoo\\bar\n"],
      ["bash", ""],
      ["text", "plain text with $PEAL_API_KEY\nsecond line\n"],
      ["text", ""],
    ];

    for (const [lang, code] of cases) {
      for (const surface of ["dark", "adaptive"] as const) {
        const lines = tokenizeCode(code, lang, surface);
        assert.strictEqual(joinTokens(lines), code);
      }
    }
  });

  it("produces exact github-dark-default and github-light-default colors for JSON snippets", () => {
    const sample =
      '{"mcpServers":{"peal":{"url":"https://api.peal.social/api/mcp","retries":3,"active":true,"note":null}}}';

    const darkLines = tokenizeCode(sample, "json", "dark");
    assert.strictEqual(findToken(darkLines, '"mcpServers"')?.darkColor, "#7EE787");
    assert.strictEqual(findToken(darkLines, '"mcpServers"')?.lightColor, undefined);
    assert.strictEqual(
      findToken(darkLines, '"https://api.peal.social/api/mcp"')?.darkColor,
      "#A5D6FF",
    );
    assert.strictEqual(findToken(darkLines, "3")?.darkColor, "#79C0FF");
    assert.strictEqual(findToken(darkLines, "true")?.darkColor, "#79C0FF");
    assert.strictEqual(findToken(darkLines, "null")?.darkColor, "#79C0FF");
    assert.strictEqual(findToken(darkLines, "{")?.darkColor, "#E6EDF3");

    const adaptiveLines = tokenizeCode(sample, "json", "adaptive");
    assert.strictEqual(findToken(adaptiveLines, '"mcpServers"')?.lightColor, "#116329");
    assert.strictEqual(findToken(adaptiveLines, '"mcpServers"')?.darkColor, "#7EE787");
    assert.strictEqual(
      findToken(adaptiveLines, '"https://api.peal.social/api/mcp"')?.lightColor,
      "#0A3069",
    );
    assert.strictEqual(findToken(adaptiveLines, "3")?.lightColor, "#0550AE");
    assert.strictEqual(findToken(adaptiveLines, "true")?.lightColor, "#0550AE");
    assert.strictEqual(findToken(adaptiveLines, "null")?.lightColor, "#0550AE");
    assert.strictEqual(findToken(adaptiveLines, "{")?.lightColor, "#1F2328");
  });

  it("produces exact dark and adaptive colors for TOML sections, values, and comments", () => {
    const sample = `# MCP config\n${codexSnippet}\nenabled = true\nretries = 3`;

    const darkLines = tokenizeCode(sample, "toml", "dark");
    assert.strictEqual(findToken(darkLines, "# MCP config")?.darkColor, "#8B949E");
    assert.strictEqual(findToken(darkLines, "mcp_servers")?.darkColor, "#FFA657");
    assert.strictEqual(findToken(darkLines, "peal")?.darkColor, "#FFA657");
    assert.strictEqual(findToken(darkLines, '"PEAL_API_KEY"')?.darkColor, "#A5D6FF");
    assert.strictEqual(findToken(darkLines, "true")?.darkColor, "#79C0FF");
    assert.strictEqual(findToken(darkLines, "3")?.darkColor, "#79C0FF");

    const adaptiveLines = tokenizeCode(sample, "toml", "adaptive");
    assert.strictEqual(findToken(adaptiveLines, "# MCP config")?.lightColor, "#6E7781");
    assert.strictEqual(findToken(adaptiveLines, "mcp_servers")?.lightColor, "#953800");
    assert.strictEqual(findToken(adaptiveLines, '"PEAL_API_KEY"')?.lightColor, "#0A3069");
    assert.strictEqual(findToken(adaptiveLines, "true")?.lightColor, "#0550AE");
    assert.strictEqual(findToken(adaptiveLines, "url = ")?.lightColor, "#1F2328");
  });

  it("highlights curl commands, flags, URLs, $PEAL_API_KEY, single quotes, and continuations", () => {
    const darkLines = tokenizeCode(curlSnippet, "bash", "dark");
    assert.strictEqual(findToken(darkLines, "curl")?.darkColor, "#FFA657");
    assert.strictEqual(findToken(darkLines, "-X")?.darkColor, "#79C0FF");
    assert.strictEqual(findToken(darkLines, "POST")?.darkColor, "#A5D6FF");
    assert.strictEqual(findToken(darkLines, mcpEndpointUrl)?.darkColor, "#A5D6FF");
    assert.strictEqual(findToken(darkLines, "\\")?.darkColor, "#FF7B72");
    assert.strictEqual(findToken(darkLines, '"Authorization: Bearer ')?.darkColor, "#A5D6FF");
    assert.strictEqual(findToken(darkLines, "$PEAL_API_KEY")?.darkColor, "#E6EDF3");
    assert.strictEqual(findToken(darkLines, '"')?.darkColor, "#A5D6FF");
    assert.strictEqual(
      findToken(darkLines, '\'{"jsonrpc":"2.0","id":1,"method":"tools/list"}\'')?.darkColor,
      "#A5D6FF",
    );

    const adaptiveLines = tokenizeCode(curlSnippet, "bash", "adaptive");
    assert.strictEqual(findToken(adaptiveLines, "curl")?.lightColor, "#953800");
    assert.strictEqual(findToken(adaptiveLines, "-X")?.lightColor, "#0550AE");
    assert.strictEqual(findToken(adaptiveLines, mcpEndpointUrl)?.lightColor, "#0A3069");
    assert.strictEqual(findToken(adaptiveLines, "\\")?.lightColor, "#CF222E");
    assert.strictEqual(findToken(adaptiveLines, "$PEAL_API_KEY")?.lightColor, "#1F2328");
  });

  it("leaves plain text tokens uncolored so they inherit surface foreground classes", () => {
    for (const surface of ["dark", "adaptive"] as const) {
      const lines = tokenizeCode("plain line", "text", surface);
      assert.strictEqual(lines.length, 1);
      assert.strictEqual(lines[0]?.[0]?.content, "plain line");
      assert.strictEqual(lines[0]?.[0]?.darkColor, undefined);
      assert.strictEqual(lines[0]?.[0]?.lightColor, undefined);
    }
  });

  it("tokenizes adversarial ReDoS inputs losslessly in linear time", () => {
    const escapedQuotes = `"${'\\"'.repeat(5000)}`;
    const repeatedBraces = "${{".repeat(5000);
    const quotedBraces = `"${repeatedBraces}"`;
    const repeatedHashes = "#".repeat(5000);
    const tomlAssignEscaped = `${"a".repeat(2000)} = ${escapedQuotes}`;

    const adversarialCases: readonly (readonly [lang: PealCodeLang, code: string])[] = [
      ["json", escapedQuotes],
      ["toml", escapedQuotes],
      ["toml", repeatedHashes],
      ["toml", tomlAssignEscaped],
      ["bash", escapedQuotes],
      ["bash", repeatedBraces],
      ["bash", quotedBraces],
      ["bash", repeatedHashes],
    ];

    for (const [lang, code] of adversarialCases) {
      const start = performance.now();
      const lines = tokenizeCode(code, lang, "dark");
      const elapsedMs = performance.now() - start;

      assert.strictEqual(joinTokens(lines), code);
      assert.isBelow(elapsedMs, 50);
    }
  });

  it.effect(
    "renders dark and adaptive surfaces with high-contrast light colors and empty-line placeholders",
    () =>
      Effect.gen(function* () {
        const darkJson = yield* renderCodeBlock('{"ok":true}\n', "json", "dark");
        assert.include(darkJson.html, 'data-language="json"');
        assert.include(darkJson.html, "bg-ui-contrast-bg-base");
        assert.include(darkJson.html, 'style="color:#7EE787"');
        assert.include(darkJson.html, 'style="color:#79C0FF"');
        assert.notInclude(darkJson.html, "--code-light");

        const adaptiveJson = yield* renderCodeBlock('{"ok":true}', "json", "adaptive");
        assert.include(adaptiveJson.html, "bg-ui-bg-subtle");
        assert.include(adaptiveJson.html, "--code-light:#116329;--code-dark:#7EE787");
        assert.include(adaptiveJson.html, "--code-light:#0550AE;--code-dark:#79C0FF");
        assert.include(adaptiveJson.html, "text-[var(--code-light)] dark:text-[var(--code-dark)]");
        assert.notInclude(adaptiveJson.html, 'style="color:#7EE787"');

        const adaptiveText = yield* renderCodeBlock("hello plain", "text", "adaptive");
        assert.include(adaptiveText.html, 'data-language="text"');
        assert.include(adaptiveText.html, "hello plain");
        assert.notInclude(adaptiveText.html, "--code-light");

        const darkText = yield* renderCodeBlock("hello dark", "text", "dark");
        assert.include(darkText.html, "hello dark");
        assert.notInclude(darkText.html, "style=");
      }),
  );
});
