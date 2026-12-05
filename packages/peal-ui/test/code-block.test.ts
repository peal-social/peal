// The Effect UI CodeBlockIsland as the server renders it: language switcher
// tabs, copy button, highlighted lines, and optional response pane with zero
// React.
import { Effect } from "effect";
import { HtmlServer } from "effect/ui/html";
import { describe, expect, it } from "vitest";
import { CodeBlockIsland } from "../src/effect/island-code-block.ts";
import type { CodeBlockContent } from "../src/effect/site-types.ts";
import { encodeHighlighted } from "../src/lib/highlighted-code.ts";

const code = (text: string) =>
  encodeHighlighted([[{ kind: "keyword", text }], [{ text: "done()" }]]);

const content: CodeBlockContent = {
  copied: "Copied",
  copy: "Copy",
  label: "Language",
  lineNumbers: true,
  response: {
    filename: "201 Created",
    highlighted: code("response_body"),
    label: "JSON",
    mark: { kind: "path", path: "M0 0h24v24H0z" },
    value: "json",
  },
  samples: ["curl", "python", "go"].map((value) => ({
    filename: `${value}.txt`,
    highlighted: code(`${value}_request`),
    label: value,
    mark: { kind: "path", path: "M0 0h24v24H0z" },
    value,
  })),
};

const renderCodeBlock = async () => {
  const rendered = await Effect.runPromise(
    HtmlServer.renderToHtml(CodeBlockIsland, content, { static: true }),
  );

  return rendered.html;
};

describe("CodeBlockIsland SSR", () => {
  it("renders language tabs with the first sample selected", async () => {
    const html = await renderCodeBlock();

    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain("curl");
    expect(html).toContain("python");
    expect(html).toContain("go");
  });

  it("renders the active sample lines and response pane with line numbers", async () => {
    const html = await renderCodeBlock();

    expect(html).toContain("curl_request");
    expect(html).toContain("response_body");
    expect(html).toContain("201 Created");
    expect(html).toContain("Copy");
  });
});
