import type { APIRoute } from "astro";

import {
  formatBlogCategory,
  formatIsoDate,
  getPublishedBlogEntries,
  SITE_ORIGIN,
} from "../lib/site-content.ts";
import { markdownResponse } from "../lib/text-response.ts";

export const GET: APIRoute = async () => {
  const entries = await getPublishedBlogEntries();

  const lines: string[] = [
    `> Documentation Index: ${SITE_ORIGIN}/llms.txt`,
    `> Canonical URL: ${SITE_ORIGIN}/blog`,
    "",
    "# Peal Blog",
    "",
    "> News from the Peal team, and how we build it.",
    "",
    `RSS feed: ${SITE_ORIGIN}/blog/rss.xml`,
    "",
  ];

  for (const entry of entries) {
    lines.push(
      `## ${entry.data.title}`,
      "",
      `- Published: ${formatIsoDate(entry.data.publishedAt)} · Category: ${formatBlogCategory(entry.data.category)}`,
      `- URL: ${SITE_ORIGIN}/blog/${entry.id}`,
      `- Markdown: ${SITE_ORIGIN}/blog/${entry.id}.md`,
      "",
      entry.data.description,
      ""
    );
  }

  return markdownResponse(lines.join("\n"));
};
