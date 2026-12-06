import type { APIRoute } from "astro";
import { getCollection } from "astro:content";

import { loadBuildShipped } from "../changelog/load.ts";
import { pageEntries } from "../changelog/page.ts";
import { indexMarkdown, siteOriginOf } from "../machine-readable.ts";

export const GET: APIRoute = async (context) => {
  const origin = siteOriginOf(context.site);

  const changelog = pageEntries(
    await getCollection("changelog"),
    "en",
    loadBuildShipped()
  ).map(({ date, entry, slug }) => ({
    date,
    slug,
    summary: entry.data.summary,
    title: entry.data.title,
  }));

  return new Response(indexMarkdown(origin, changelog), {
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
};
