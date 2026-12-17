import rss from "@astrojs/rss";
import type { APIContext } from "astro";

import { changelogEntries } from "../data/changelog.ts";

export const GET = async (context: APIContext) =>
  await rss({
    description:
      "Product updates for Peal — open-source social scheduling and Meta/Google Ads control plane.",
    items: changelogEntries.map((entry) => ({
      description: entry.summary,
      link: `/changelog/#${entry.slug}`,
      pubDate: new Date(`${entry.date}T00:00:00Z`),
      title: `${entry.version} — ${entry.title}`,
    })),
    site: context.site ?? "https://peal.social",
    title: "Peal Changelog",
    trailingSlash: false,
  });
