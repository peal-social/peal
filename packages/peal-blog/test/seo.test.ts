import { describe, expect, it } from "vitest";

import { editorialGuides } from "../src/guides.ts";
import {
  blogAlternates,
  blogLlmsTxt,
  blogLinkHeader,
  blogRssXml,
  blogSitemapXml,
  portableTextToMarkdown,
} from "../src/seo.ts";
import type { SeoPostRecord } from "../src/seo.ts";

const samplePosts: readonly SeoPostRecord[] = [
  {
    excerpt: "Synthetic post summary for testing.",
    locale: "en",
    publishedAt: new Date("2026-11-10T10:00:00Z"),
    slug: "synthetic-release-post",
    title: "Synthetic Release Post",
    updatedAt: new Date("2026-11-12T10:00:00Z"),
  },
];

describe("peal-blog SEO, JSON-LD, and machine-readable endpoints", () => {
  it("builds hreflang alternates and HTTP Link discovery headers", () => {
    const alternates = blogAlternates("https://peal.social", "/blog", {
      en: "guides/test",
      fr: "guides/test",
    });

    const link = blogLinkHeader("https://peal.social", "/blog/guides/test.md");

    expect(alternates.map((entry) => entry.hreflang)).toEqual([
      "en",
      "fr",
      "x-default",
    ]);
    expect(link).toContain('rel="alternate"; type="text/markdown"');
    expect(link).toContain('rel="describedby"; type="text/plain"');
    expect(link).toContain(
      'rel="api-catalog"; type="application/linkset+json"'
    );
  });

  it("wires lastmod on every guide and published post in /blog/sitemap.xml", () => {
    const guides = [...editorialGuides("en"), ...editorialGuides("fr")];

    const xml = blogSitemapXml({
      base: "/blog",
      guides,
      posts: samplePosts,
      site: "https://peal.social",
    });

    const urlCount = xml.match(/<url>/gu)?.length ?? 0;

    const lastmodCount =
      xml.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/gu)?.length ?? 0;

    expect(urlCount).toBe(2 + guides.length + samplePosts.length);
    expect(lastmodCount).toBe(urlCount);
    expect(xml).toContain("<lastmod>2026-11-12</lastmod>");
  });

  it("generates RSS, llms.txt, and PortableText Markdown cleanly", () => {
    const guides = [...editorialGuides("en"), ...editorialGuides("fr")];

    const rss = blogRssXml({
      base: "/blog",
      guides,
      posts: samplePosts,
      site: "https://peal.social",
    });

    const llms = blogLlmsTxt({
      base: "/blog",
      guides,
      posts: samplePosts,
      site: "https://peal.social",
    });

    const md = portableTextToMarkdown([
      {
        _key: "b1",
        _type: "block",
        children: [{ _key: "s1", _type: "span", text: "Section Heading" }],
        style: "h2",
      },
      {
        _key: "b2",
        _type: "block",
        children: [{ _key: "s2", _type: "span", text: "Body paragraph text." }],
        style: "normal",
      },
    ]);

    expect(rss).toContain('<rss version="2.0">');
    expect(rss).toContain("Synthetic Release Post");
    expect(llms).toContain(".md)");
    expect(md).toContain("## Section Heading");
    expect(md).toContain("Body paragraph text.");
  });
});
