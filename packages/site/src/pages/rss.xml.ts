import rss from "@astrojs/rss";
import type { APIContext } from "astro";
import { getCollection } from "astro:content";

import { SITE_ORIGIN } from "../lib/site-content.ts";

export const GET = async (context: APIContext) => {
  const rawEntries = await getCollection("changelog");
  const site = context.site ?? new URL(SITE_ORIGIN);
  const selfHref = new URL("/rss.xml", site).href;

  const entries = [...rawEntries].toSorted(
    (left, right) =>
      right.data.publishedAt.getTime() - left.data.publishedAt.getTime()
  );

  return await rss({
    customData: `<language>en-us</language><atom:link href="${selfHref}" rel="self" type="application/rss+xml" />`,
    description:
      "New releases of Peal, the modern marketing infrastructure for teams and agents.",
    items: entries.map((entry) => ({
      description: entry.data.summary,
      link: `/changelog/${entry.id}`,
      pubDate: entry.data.publishedAt,
      title: `${entry.data.version}: ${entry.data.title}`,
    })),
    site,
    title: "Peal changelog",
    trailingSlash: false,
    xmlns: { atom: "http://www.w3.org/2005/Atom" },
  });
};
