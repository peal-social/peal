import type { APIRoute } from "astro";
import { getCollection } from "astro:content";

import { cleanRawMarkdown, SITE_ORIGIN } from "../../lib/site-content.ts";

export const GET: APIRoute = async () => {
  const rawEntries = await getCollection("changelog");

  const entries = [...rawEntries].toSorted(
    (left, right) =>
      right.data.publishedAt.getTime() - left.data.publishedAt.getTime()
  );

  const feed = {
    description:
      "Product updates for Peal — open-source social scheduling and Meta/Google Ads control plane.",
    feed_url: `${SITE_ORIGIN}/changelog/feed.json`,
    home_page_url: `${SITE_ORIGIN}/changelog`,
    items: entries.map((entry) => ({
      content_text: `${entry.data.summary}\n\n${cleanRawMarkdown(entry.body ?? "")}`,
      date_published: entry.data.publishedAt.toISOString(),
      id: `${SITE_ORIGIN}/changelog/${entry.id}`,
      summary: entry.data.summary,
      tags: [
        entry.data.version,
        ...entry.data.categories,
        ...entry.data.surfaces,
      ],
      title: `${entry.data.version} — ${entry.data.title}`,
      url: `${SITE_ORIGIN}/changelog/${entry.id}`,
    })),
    language: "en-US",
    title: "Peal Changelog",
    version: "https://jsonfeed.org/version/1.1",
  };

  return new Response(JSON.stringify(feed, null, 2), {
    headers: {
      "Content-Type": "application/feed+json; charset=utf-8",
    },
  });
};
