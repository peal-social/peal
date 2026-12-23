import rss from "@astrojs/rss";
import type { APIContext } from "astro";
import { getCollection } from "astro:content";

export const GET = async (context: APIContext) => {
  const rawEntries = await getCollection("changelog");

  const entries = [...rawEntries].toSorted(
    (left, right) =>
      right.data.publishedAt.getTime() - left.data.publishedAt.getTime()
  );

  return await rss({
    description:
      "New releases of Peal, the modern marketing infrastructure for teams and agents.",
    items: entries.map((entry) => ({
      description: entry.data.summary,
      link: `/changelog/${entry.id}`,
      pubDate: entry.data.publishedAt,
      title: `${entry.data.version}: ${entry.data.title}`,
    })),
    site: context.site ?? "https://peal.social",
    title: "Peal changelog",
    trailingSlash: false,
  });
};
