import { assert, describe, it } from "@effect/vitest";
import { textOfHtml } from "../../../src/Publishing/Feeds/HtmlText.ts";

describe("textOfHtml", () => {
  it("decodes lowercase and uppercase hex, decimal, and named HTML entities", () => {
    assert.strictEqual(
      textOfHtml("Peal&#x27;s &amp; &#X27;quote&#X2019; &#8212; ok"),
      "Peal's & 'quote\u2019 \u2014 ok",
    );
    assert.strictEqual(textOfHtml("A&nbsp;B"), "A B");
  });

  it("drops script and style blocks, preserves br/p breaks, and keeps escaped tags as text", () => {
    assert.strictEqual(
      textOfHtml(
        "<style>body{color:red}</style><p>One<br/>Two</p><p>&lt;b&gt;Three&lt;/b&gt;</p><script>alert(1)</script>",
      ),
      "One\nTwo\n\n<b>Three</b>",
    );
  });

  it("keeps invalid, NUL, and surrogate numeric entities unchanged", () => {
    assert.strictEqual(
      textOfHtml("&#0; &#xD800; &#x110000; &unknownEntity;"),
      "&#0; &#xD800; &#x110000; &unknownEntity;",
    );
  });
});
