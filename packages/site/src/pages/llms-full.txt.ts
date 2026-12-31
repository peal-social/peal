import type { APIRoute } from "astro";
import { getCollection } from "astro:content";

import {
  absolutizeDocsLinks,
  cleanRawMarkdown,
} from "../lib/agent-markdown.ts";
import { renderDocBody } from "../lib/docs-markdown.ts";
import { docsMarkdownHref, sortDocs } from "../lib/docs-nav.ts";
import { pricingMarkdown } from "../lib/pricing-markdown.ts";
import {
  formatIsoDate,
  getPublishedBlogEntries,
  getSortedChangelogEntries,
  SITE_ORIGIN,
} from "../lib/site-content.ts";
import { plainTextResponse } from "../lib/text-response.ts";

export const GET: APIRoute = async () => {
  const [docs, sortedBlog, sortedChangelog] = await Promise.all([
    getCollection("docs"),
    getPublishedBlogEntries(),
    getSortedChangelogEntries(),
  ]);

  const sortedDocs = sortDocs(docs);

  const sections: string[] = [
    "# Peal: all documentation",
    "",
    `> Documentation Index: ${SITE_ORIGIN}/llms.txt`,
    "",
    "Every guide, pricing table, changelog entry, and blog post. API endpoints aren't included: find them at",
    `${SITE_ORIGIN}/docs/api-reference/llms.txt or in https://api.peal.social/openapi.json.`,
    "",
    "---",
    "",
    `<!-- Source: ${SITE_ORIGIN}/pricing.md -->`,
    pricingMarkdown(SITE_ORIGIN),
    "",
  ];

  for (const entry of sortedDocs) {
    sections.push(
      "---",
      "",
      `<!-- Source: ${SITE_ORIGIN}${docsMarkdownHref(entry.id)} -->`,
      `# ${entry.data.title}`,
      "",
      `> ${entry.data.description}`,
      "",
      renderDocBody(entry),
      ""
    );
  }

  for (const entry of sortedChangelog) {
    sections.push(
      "---",
      "",
      `<!-- Source: ${SITE_ORIGIN}/changelog/${entry.id}.md -->`,
      `# Changelog ${entry.data.version}: ${entry.data.title}`,
      "",
      `> Released ${formatIsoDate(entry.data.publishedAt)} · Surfaces: ${entry.data.surfaces.join(", ")}`,
      "",
      entry.data.summary,
      "",
      absolutizeDocsLinks(cleanRawMarkdown(entry.body ?? ""), SITE_ORIGIN),
      ""
    );
  }

  for (const entry of sortedBlog) {
    sections.push(
      "---",
      "",
      `<!-- Source: ${SITE_ORIGIN}/blog/${entry.id}.md -->`,
      `# Blog: ${entry.data.title}`,
      "",
      `> Published ${formatIsoDate(entry.data.publishedAt)} · Category: ${entry.data.category} · Tags: ${entry.data.tags.join(", ")}`,
      "",
      absolutizeDocsLinks(cleanRawMarkdown(entry.body ?? ""), SITE_ORIGIN),
      ""
    );
  }

  return plainTextResponse(sections.join("\n"));
};
