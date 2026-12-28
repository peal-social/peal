import rss from "@astrojs/rss";
import type { APIContext } from "astro";

import {
  getPublishedBlogEntries,
  SITE_ORIGIN,
} from "../../lib/site-content.ts";

export const GET = async (context: APIContext) => {
  const entries = await getPublishedBlogEntries();
  const site = context.site ?? new URL(SITE_ORIGIN);
  const selfHref = new URL("/blog/rss.xml", site).href;

  return await rss({
    customData: `<language>en-us</language><atom:link href="${selfHref}" rel="self" type="application/rss+xml" />`,
    description: "News from the Peal team, and how we build it.",
    items: entries.map((entry) => ({
      categories: [...new Set([entry.data.category, ...entry.data.tags])],
      description: entry.data.description,
      link: `/blog/${entry.id}`,
      pubDate: entry.data.publishedAt,
      title: entry.data.title,
    })),
    site,
    title: "Peal blog",
    trailingSlash: false,
    xmlns: { atom: "http://www.w3.org/2005/Atom" },
  });
};
