import type { APIRoute } from "astro";

import {
  absolutizeDocsLinks,
  cleanRawMarkdown,
} from "../../lib/agent-markdown.ts";
import {
  getSortedChangelogEntries,
  SITE_ORIGIN,
} from "../../lib/site-content.ts";

export const GET: APIRoute = async () => {
  const entries = await getSortedChangelogEntries();

  const feed = {
    description:
      "New releases of Peal, the modern marketing infrastructure for teams and agents.",
    feed_url: `${SITE_ORIGIN}/changelog/feed.json`,
    home_page_url: `${SITE_ORIGIN}/changelog`,
    items: entries.map((entry) => ({
      content_text: `${entry.data.summary}\n\n${absolutizeDocsLinks(cleanRawMarkdown(entry.body ?? ""), SITE_ORIGIN)}`,
      date_published: entry.data.publishedAt.toISOString(),
      id: `${SITE_ORIGIN}/changelog/${entry.id}`,
      summary: entry.data.summary,
      tags: [
        ...new Set([
          entry.data.version,
          ...entry.data.categories,
          ...entry.data.surfaces,
        ]),
      ],
      title: `${entry.data.version}: ${entry.data.title}`,
      url: `${SITE_ORIGIN}/changelog/${entry.id}`,
    })),
    language: "en",
    title: "Peal changelog",
    version: "https://jsonfeed.org/version/1.1",
  };

  return new Response(JSON.stringify(feed, null, 2), {
    headers: {
      "Content-Type": "application/feed+json; charset=utf-8",
    },
  });
};
