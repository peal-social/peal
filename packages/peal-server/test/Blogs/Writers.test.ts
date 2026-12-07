import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Body } from "peal-domain-blogs/Article/Body";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { articleHtml } from "../../src/Blogs/ArticleHtml.ts";
import { articleMarkdown } from "../../src/Blogs/ArticleMarkdown.ts";

// The writers that turn an article's body into what a site takes, HTML
// (WordPress) and Markdown (DEV, Hashnode), ported with their tests from
// packages/peal-server/test/articles/domain/ on main. Synthetic text only.

const decode = Schema.decodeUnknownOption(Body);

const imageId = MediaAssetId.make("0199a000-0000-7000-8000-000000000a01");

// A document as the editor writes it, before it is decoded.
type Written = Schema.Json;

const doc = (...content: Array<Written>): Body => {
  const decoded = decode({ content, type: "doc" });
  if (Option.isNone(decoded)) throw new Error("The test's document does not decode");
  return decoded.value;
};

const text = (value: string, marks?: Written) =>
  marks === undefined ? { text: value, type: "text" } : { marks, text: value, type: "text" };

const paragraph = (...content: Array<Written>) => ({ content, type: "paragraph" });

describe("the body's allow-list", () => {
  it("decodes nothing outside it: no other node, mark, attribute or address", () => {
    expect(Option.isSome(decode({ type: "doc", content: [paragraph(text("plain"))] }))).toBe(true);
    for (const content of [
      [{ type: "html", content: [text("<b>raw</b>")] }],
      [paragraph(text("x", [{ type: "underline" }]))],
      [paragraph(text("x", [{ type: "link", attrs: { href: "javascript:alert(1)" } }]))],
      [paragraph(text("x", [{ type: "link", attrs: { href: "data:text/html,hi" } }]))],
      [{ type: "heading", attrs: { level: 1 }, content: [text("title")] }],
      [{ type: "image", attrs: { alt: "a", src: "https://example.test/a.png" } }],
      [paragraph(text("nul \u0000 inside"))],
    ]) {
      expect(Option.isNone(decode({ type: "doc", content }))).toBe(true);
    }
  });
});

describe("an article's HTML", () => {
  it("is written from the document alone, every text and address escaped", () => {
    const html = articleHtml(
      doc(
        {
          attrs: { level: 2 },
          content: [text("Tips & <tricks>")],
          type: "heading",
        },
        paragraph(
          text("Read "),
          text('the "guide"', [
            { type: "italic" },
            {
              attrs: { href: 'https://garden.example/?a=1&b="2"' },
              type: "link",
            },
          ]),
          { type: "hardBreak" },
          text("<script>alert(1)</script>", [{ type: "code" }]),
        ),
      ),
      new Map(),
    );

    expect(html).toBe(
      '<h2>Tips &amp; &lt;tricks&gt;</h2>\n<p>Read <a href="https://garden.example/?a=1&amp;b=&quot;2&quot;"><em>the &quot;guide&quot;</em></a><br><code>&lt;script&gt;alert(1)&lt;/script&gt;</code></p>',
    );
  });

  it("writes lists, quotes, rules and code blocks", () => {
    const html = articleHtml(
      doc(
        {
          content: [
            { content: [paragraph(text("Peas"))], type: "listItem" },
            {
              content: [
                paragraph(text("Beans")),
                {
                  content: [{ content: [paragraph(text("Runner"))], type: "listItem" }],
                  type: "bulletList",
                },
              ],
              type: "listItem",
            },
          ],
          type: "bulletList",
        },
        {
          attrs: { start: 3 },
          content: [{ content: [paragraph(text("Third"))], type: "listItem" }],
          type: "orderedList",
        },
        { content: [paragraph(text("Wait."))], type: "blockquote" },
        { type: "horizontalRule" },
        { content: [text("a < b")], type: "codeBlock" },
      ),
      new Map(),
    );

    expect(html).toBe(
      [
        "<ul><li><p>Peas</p></li><li><p>Beans</p><ul><li><p>Runner</p></li></ul></li></ul>",
        '<ol start="3"><li><p>Third</p></li></ol>',
        "<blockquote><p>Wait.</p></blockquote>",
        "<hr>",
        "<pre><code>a &lt; b</code></pre>",
      ].join("\n"),
    );
  });

  it("shows an image at the address the site gave it, and leaves out one it has none for", () => {
    const image = {
      attrs: { alt: 'Peas "in a row"', assetId: imageId },
      type: "image",
    };

    expect(
      articleHtml(
        doc(image),
        new Map([[imageId, "https://garden.example/wp-content/uploads/peas.jpg"]]),
      ),
    ).toBe(
      '<figure><img src="https://garden.example/wp-content/uploads/peas.jpg" alt="Peas &quot;in a row&quot;"></figure>',
    );
    expect(articleHtml(doc(image), new Map())).toBe("");
  });
});

const none = new Map();

describe("an article's body as Markdown", () => {
  it("writes headings, paragraphs, lists, quotes, code and rules", () => {
    const written = articleMarkdown(
      doc(
        { attrs: { level: 2 }, content: [text("Sow early")], type: "heading" },
        paragraph(text("Peas first.")),
        {
          content: [
            { content: [paragraph(text("one"))], type: "listItem" },
            { content: [paragraph(text("two"))], type: "listItem" },
          ],
          type: "bulletList",
        },
        {
          attrs: { start: 3 },
          content: [{ content: [paragraph(text("three"))], type: "listItem" }],
          type: "orderedList",
        },
        { content: [paragraph(text("quoted"))], type: "blockquote" },
        { content: [text("let a = `b`;")], type: "codeBlock" },
        { type: "horizontalRule" },
      ),
      none,
    );

    expect(written).toBe(
      [
        "## Sow early",
        "Peas first\\.",
        "- one\n- two",
        "3. three",
        "> quoted",
        "```\nlet a = `b`;\n```",
        "***",
      ].join("\n\n"),
    );
  });

  it("numbers an ordered list from its start", () => {
    const written = articleMarkdown(
      doc({
        content: [
          { content: [paragraph(text("a"))], type: "listItem" },
          { content: [paragraph(text("b"))], type: "listItem" },
        ],
        type: "orderedList",
      }),
      none,
    );

    expect(written).toBe("1. a\n2. b");
  });

  it("writes marks and links, the spaces at their edges outside", () => {
    const written = articleMarkdown(
      doc(
        paragraph(
          text("plain "),
          text("bold ", [{ type: "bold" }]),
          text("both", [{ type: "bold" }, { type: "italic" }]),
          text(" gone", [{ type: "strike" }]),
          text(" "),
          text("x()", [{ type: "code" }]),
          text(" "),
          text("site", [
            // The allow-list takes no address with a space: the model refuses it.
            { attrs: { href: "https://example.com/a(b)c" }, type: "link" },
          ]),
        ),
      ),
      none,
    );

    expect(written).toBe(
      "plain **bold *both*** ~~gone~~ `x()` [site](https://example.com/a%28b%29c)",
    );
  });

  it("keeps a member's text as text: no markup, no HTML, no template tag, no embed", () => {
    const written = articleMarkdown(
      doc(
        paragraph(text("# not a heading")),
        paragraph(
          text(
            "<script>alert(1)</script> & {% embed x %} {{ y }} %[https://e.example] *a* _b_ [c](d) ![e](f) | ~g~",
          ),
        ),
        paragraph(text("1. not a list")),
        paragraph(text("- not an item")),
      ),
      none,
    );

    expect(written).toBe(
      [
        "\\# not a heading",
        "&lt;script&gt;alert\\(1\\)&lt;/script&gt; &amp; &#123;% embed x %&#125; &#123;&#123; y &#125;&#125; %\\[https://e\\.example\\] \\*a\\* \\_b\\_ \\[c\\]\\(d\\) \\!\\[e\\]\\(f\\) \\| \\~g\\~",
        "1\\. not a list",
        "\\- not an item",
      ].join("\n\n"),
    );
  });

  it("fences code longer than any run of backticks it holds", () => {
    const written = articleMarkdown(
      doc(
        { content: [text("```\nfenced")], type: "codeBlock" },
        paragraph(text("a ``b`` c", [{ type: "code" }])),
      ),
      none,
    );

    expect(written).toBe("````\n```\nfenced\n````\n\n``` a ``b`` c ```");
  });

  it("shows images at the addresses the site gave, and leaves out the others", () => {
    const written = articleMarkdown(
      doc(
        { attrs: { alt: "A [row] of peas", assetId: imageId }, type: "image" },
        {
          attrs: {
            alt: "missing",
            assetId: MediaAssetId.make("0199a000-0000-7000-8000-000000000a02"),
          },
          type: "image",
        },
      ),
      new Map([[imageId, "https://media.example/peas (1).png"]]),
    );

    expect(written).toBe("![A \\[row\\] of peas](https://media.example/peas%20%281%29.png)");
  });

  it("breaks a line where the editor did, and nests lists under their item", () => {
    const written = articleMarkdown(
      doc(paragraph(text("one"), { type: "hardBreak" }, text("two")), {
        content: [
          {
            content: [
              paragraph(text("outer")),
              {
                content: [{ content: [paragraph(text("inner"))], type: "listItem" }],
                type: "bulletList",
              },
            ],
            type: "listItem",
          },
        ],
        type: "bulletList",
      }),
      none,
    );

    expect(written).toBe("one\\\ntwo\n\n- outer\n\n  - inner");
  });
});

const forem = (...content: Array<Written>) => articleMarkdown(doc(...content), none, "forem");

describe("an article's body as DEV's Markdown", () => {
  it("writes each brace a member typed as Liquid's own text, never a tag", () => {
    expect(forem(paragraph(text("a {{ b }} {% embed https://e.example %} c")))).toBe(
      "a {{ '{' }}{{ '{' }} b }} {{ '{' }}% embed https\\://e\\.example %} c",
    );
  });

  it("leaves a dollar alone, and breaks a line with two spaces", () => {
    expect(forem(paragraph(text("It costs $5"), { type: "hardBreak" }, text("then")))).toBe(
      "It costs $5  \nthen",
    );
  });

  it("links no address: its colon is escaped, before Redcarpet's autolink", () => {
    expect(forem(paragraph(text("see https://example.com/a_b")))).toBe(
      "see https\\://example\\.com/a\\_b",
    );
  });

  it("writes a member's backtick as an entity, which Forem's code pass skips", () => {
    expect(forem(paragraph(text("a `{ b }` c")))).toBe("a &#96;{{ '{' }} b }&#96; c");
  });

  it("mentions nobody: an at sign is followed by a word joiner", () => {
    expect(forem(paragraph(text("thanks @ben and a@b")))).toBe("thanks @\u2060ben and a&#64;b");
  });

  it("writes an image's alt text as it reads, inside the image, and never a tag", () => {
    const written = articleMarkdown(
      doc(
        { attrs: { alt: "a_b *c* & d", assetId: imageId }, type: "image" },
        { attrs: { alt: "A [row] of {{ x", assetId: imageId }, type: "image" },
        { attrs: { alt: "x]\ny\\", assetId: imageId }, type: "image" },
      ),
      new Map([[imageId, "https://media.example/peas.png"]]),
      "forem",
    );

    expect(written).toBe(
      [
        "![a_b *c* & d](https://media.example/peas.png)",
        "![A [row] of {{ '{' }}{{ '{' }} x](https://media.example/peas.png)",
        "![x\\] y\\\\](https://media.example/peas.png)",
      ].join("\n\n"),
    );
  });
});

describe("Markdown that would show its syntax", () => {
  it("starts no code block from the spaces a paragraph begins with", () => {
    expect(articleMarkdown(doc(paragraph(text("    indented"))), none)).toBe("indented");
  });

  it("closes a mark that ends in punctuation before a letter, as HTML", () => {
    expect(
      articleMarkdown(doc(paragraph(text("Note:", [{ type: "bold" }]), text("text"))), none),
    ).toBe("<strong>Note:</strong>text");
  });

  it("keeps two lists in a row apart", () => {
    const list = {
      content: [{ content: [paragraph(text("one"))], type: "listItem" }],
      type: "bulletList",
    };

    expect(articleMarkdown(doc(list, list), none)).toBe("- one\n\n<!-- -->\n\n- one");
  });
});
