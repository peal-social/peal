import type { APIRoute } from "astro";

import {
  formatIsoDate,
  getSortedChangelogEntries,
  SITE_ORIGIN,
} from "../lib/site-content.ts";
import { markdownResponse } from "../lib/text-response.ts";

export const GET: APIRoute = async () => {
  const entries = await getSortedChangelogEntries();

  const lines: string[] = [
    `> Documentation Index: ${SITE_ORIGIN}/llms.txt`,
    `> Canonical URL: ${SITE_ORIGIN}/changelog`,
    "",
    "# Peal Changelog",
    "",
    "> Changes to Peal Cloud and to the version you host.",
    "",
    `RSS feed: ${SITE_ORIGIN}/rss.xml · JSON Feed: ${SITE_ORIGIN}/changelog/feed.json`,
    "",
  ];

  if (entries.length === 0) {
    lines.push("No entries yet.", "");
  }

  for (const entry of entries) {
    lines.push(
      `## ${entry.data.version}: ${entry.data.title}`,
      "",
      `- Released: ${formatIsoDate(entry.data.publishedAt)} · Surfaces: ${entry.data.surfaces.join(", ")}`,
      `- URL: ${SITE_ORIGIN}/changelog/${entry.id}`,
      `- Markdown: ${SITE_ORIGIN}/changelog/${entry.id}.md`,
      "",
      entry.data.summary,
      ""
    );
  }

  return markdownResponse(lines.join("\n"));
};
