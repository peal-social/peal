import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  checkSiteLinks,
  decodeEntities,
  stripNonMarkup,
} from "./check-site-links.ts";

const writeFile = (root: string, relPath: string, content: string): void => {
  const fullPath = path.join(root, relPath);

  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf-8");
};

const createValidDistFixture = (root: string): void => {
  writeFile(
    root,
    "index.html",
    `<!doctype html>
<html>
  <head>
    <link rel="stylesheet" href="/_astro/app.css" />
    <link rel="canonical" href="https://peal.social/" />
  </head>
  <body>
    <main id="main-content">
      <a href="#features">Features</a>
      <a href="/docs#quickstart">Docs</a>
      <a href="https://github.com/peal-social/peal">External</a>
      <img src="/logo.svg" alt="Peal" />
      <section id="features"><h1>Peal</h1></section>
    </main>
    <script>const ignored = '<a href="/does-not-exist">x</a><img src="/nope.png">';</script>
  </body>
</html>`
  );
  writeFile(
    root,
    "docs/index.html",
    `<!doctype html>
<html>
  <body>
    <h1 id="quickstart">Quickstart</h1>
    <a href="/">Home</a>
  </body>
</html>`
  );
  writeFile(
    root,
    "blog/first-post/index.html",
    `<!doctype html><html><body><h1>First Post</h1></body></html>`
  );
  writeFile(
    root,
    "changelog/v2/index.html",
    `<!doctype html><html><body><h1>v2</h1></body></html>`
  );
  writeFile(root, "_astro/app.css", "body { margin: 0; }");
  writeFile(root, "logo.svg", "<svg></svg>");
  writeFile(root, "docs/mcp.md", "# MCP\n");
  writeFile(
    root,
    "llms.txt",
    [
      "# Peal",
      "- [Home](https://peal.social/)",
      "- [Docs](https://peal.social/docs)",
      "- [MCP](https://peal.social/docs/mcp.md)",
      "- [External](https://github.com/peal-social/peal)",
    ].join("\n")
  );
  writeFile(
    root,
    "search-index.json",
    JSON.stringify({
      items: [
        { href: "/" },
        { href: "/docs#quickstart" },
        { href: "/blog/first-post" },
      ],
    })
  );
  writeFile(
    root,
    "rss.xml",
    `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><link>https://peal.social</link><item><link>https://peal.social/changelog/v2</link><guid>https://peal.social/changelog/v2</guid></item></channel></rss>`
  );
  writeFile(
    root,
    "blog/rss.xml",
    `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><link>https://peal.social</link><item><link>https://peal.social/blog/first-post</link><guid>https://peal.social/blog/first-post</guid></item></channel></rss>`
  );
};

describe("check-site-links", () => {
  it("passes on a valid built static dist directory and ignores inline script strings", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "peal-site-links-ok-"));

    try {
      createValidDistFixture(tempDir);

      const result = await checkSiteLinks({ distDir: tempDir });

      expect(result.violations).toStrictEqual([]);
      expect(result.checkedFiles).toBe(8);
      expect(result.checkedTargets).toBeGreaterThan(0);
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("fails when dist/dev exists in built artifacts", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "peal-site-links-dev-"));

    try {
      createValidDistFixture(tempDir);
      writeFile(
        tempDir,
        "dev/index.html",
        "<html><body><h1>Dev</h1></body></html>"
      );

      const result = await checkSiteLinks({ distDir: tempDir });

      expect(
        result.violations.some((item) => item.kind === "dev-artifact")
      ).toBe(true);
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("reports broken internal hrefs, broken same-page and cross-page anchors, and missing local images", async () => {
    const tempDir = mkdtempSync(
      path.join(os.tmpdir(), "peal-site-links-broken-")
    );

    try {
      createValidDistFixture(tempDir);
      writeFile(
        tempDir,
        "docs/index.html",
        `<!doctype html>
<html>
  <body>
    <h1 id="quickstart">Quickstart</h1>
    <a href="/missing-page">Missing Page</a>
    <a href="#missing-local-anchor">Missing Local Anchor</a>
    <a href="/#missing-home-anchor">Missing Home Anchor</a>
    <img src="/images/missing-hero.png" alt="Missing" />
  </body>
</html>`
      );

      const result = await checkSiteLinks({ distDir: tempDir });

      const summary = result.violations.map(({ file, kind, target }) => ({
        file,
        kind,
        target,
      }));

      expect(summary).toContainEqual({
        file: "docs/index.html",
        kind: "broken-href",
        target: "/missing-page",
      });
      expect(summary).toContainEqual({
        file: "docs/index.html",
        kind: "broken-anchor",
        target: "#missing-local-anchor",
      });
      expect(summary).toContainEqual({
        file: "docs/index.html",
        kind: "broken-anchor",
        target: "/#missing-home-anchor",
      });
      expect(summary).toContainEqual({
        file: "docs/index.html",
        kind: "broken-image",
        target: "/images/missing-hero.png",
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("reports broken internal URLs in llms.txt, search-index.json, rss.xml, and blog/rss.xml", async () => {
    const tempDir = mkdtempSync(
      path.join(os.tmpdir(), "peal-site-links-feeds-")
    );

    try {
      createValidDistFixture(tempDir);
      writeFile(
        tempDir,
        "llms.txt",
        "- [Broken](https://peal.social/docs/does-not-exist.md)\n"
      );
      writeFile(
        tempDir,
        "search-index.json",
        JSON.stringify({
          items: [
            { href: "/docs#wrong-heading-slug" },
            { href: "/nonexistent-route" },
          ],
        })
      );
      writeFile(
        tempDir,
        "rss.xml",
        `<?xml version="1.0"?><rss version="2.0"><channel><item><link>https://peal.social/changelog/missing-release</link></item></channel></rss>`
      );
      writeFile(
        tempDir,
        "blog/rss.xml",
        `<?xml version="1.0"?><rss version="2.0"><channel><item><link>https://peal.social/blog/missing-post</link></item></channel></rss>`
      );

      const result = await checkSiteLinks({ distDir: tempDir });

      const summary = result.violations.map(({ file, kind, target }) => ({
        file,
        kind,
        target,
      }));

      expect(summary).toContainEqual({
        file: "llms.txt",
        kind: "broken-feed-url",
        target: "/docs/does-not-exist.md",
      });
      expect(summary).toContainEqual({
        file: "search-index.json",
        kind: "broken-anchor",
        target: "/docs#wrong-heading-slug",
      });
      expect(summary).toContainEqual({
        file: "search-index.json",
        kind: "broken-feed-url",
        target: "/nonexistent-route",
      });
      expect(summary).toContainEqual({
        file: "rss.xml",
        kind: "broken-feed-url",
        target: "/changelog/missing-release",
      });
      expect(summary).toContainEqual({
        file: "blog/rss.xml",
        kind: "broken-feed-url",
        target: "/blog/missing-post",
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("decodes HTML and XML entities in a single pass without double-unescaping", () => {
    expect(decodeEntities("&amp;lt;script&amp;gt;")).toBe("&lt;script&gt;");
    expect(decodeEntities("&amp;quot;&amp;#39;&amp;apos;&amp;amp;")).toBe(
      "&quot;&#39;&apos;&amp;"
    );
    expect(decodeEntities("&lt;a href=&quot;/docs&quot;&gt;&apos;")).toBe(
      `<a href="/docs">'`
    );
  });

  it("strips script/style blocks with whitespace in closing tags, HTML5 comments, and Unicode prefix characters", () => {
    const html = [
      "<p>İstanbul</p>",
      '<a href="/ok">OK</a>',
      "<!-->",
      "<!--->",
      '<script type="module">const a = "<a href=/bad1>x</a>";</script >',
      "<STYLE>.x::after { content: '<a href=/bad2>y</a>'; }</STYLE\t>",
      '<!-- <a href="/bad3">comment</a> --!>',
      '<!-- <a href="/bad4">std</a> -->',
      '<a href="/after">After</a>',
    ].join("");

    const cleaned = stripNonMarkup(html);

    expect(cleaned).toContain("İstanbul");
    expect(cleaned).toContain("/ok");
    expect(cleaned).toContain("/after");
    expect(cleaned).not.toContain("/bad1");
    expect(cleaned).not.toContain("/bad2");
    expect(cleaned).not.toContain("/bad3");
    expect(cleaned).not.toContain("/bad4");
  });

  it("reports missing-dist when the target directory does not exist", async () => {
    const missingDir = path.join(os.tmpdir(), "peal-site-links-does-not-exist");
    const result = await checkSiteLinks({ distDir: missingDir });

    expect(result.violations).toHaveLength(1);
    expect(result.violations[0]?.kind).toBe("missing-dist");
  });
});
