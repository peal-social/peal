import rss from "@astrojs/rss";
import type { APIContext } from "astro";
import { getCollection } from "astro:content";

export const GET = async (context: APIContext) => {
  const rawEntries = await getCollection("blog");

  const entries = rawEntries
    .filter((entry) => entry.data.draft !== true)
    .toSorted(
      (left, right) =>
        right.data.publishedAt.getTime() - left.data.publishedAt.getTime()
    );

  return await rss({
    description: "News from the Peal team, and how we build it.",
    items: entries.map((entry) => ({
      categories: [entry.data.category, ...entry.data.tags],
      description: entry.data.description,
      link: `/blog/${entry.id}`,
      pubDate: entry.data.publishedAt,
      title: entry.data.title,
    })),
    site: context.site ?? "https://peal.social",
    title: "Peal blog",
    trailingSlash: false,
  });
};
