import type { APIRoute } from "astro";
import { getCollection } from "astro:content";

import { loadBuildShipped } from "../changelog/load.ts";
import { pageEntries } from "../changelog/page.ts";
import {
  siteOriginOf,
  siteSitemapRoutes,
  sitemapXml,
} from "../machine-readable.ts";

const isoDate = (value: Date | undefined): string | undefined =>
  value === undefined ? undefined : value.toISOString().slice(0, 10);

export const GET: APIRoute = async (context) => {
  const origin = siteOriginOf(context.site);

  const changelogEntries = pageEntries(
    await getCollection("changelog"),
    "en",
    loadBuildShipped()
  );

  const latestChangelogDate = changelogEntries[0]?.date;

  const legalEntries = await getCollection("legal");

  const legalDates: Record<string, string | undefined> = {};

  for (const entry of legalEntries) {
    if (entry.id.startsWith("en/")) {
      const slug = entry.id.slice("en/".length);
      const updated = entry.data.updated ?? entry.data.effective;

      legalDates[slug] = isoDate(updated);
    }
  }

  const routes = siteSitemapRoutes(latestChangelogDate, legalDates);

  return new Response(sitemapXml(origin, routes), {
    headers: { "content-type": "application/xml; charset=utf-8" },
  });
};
