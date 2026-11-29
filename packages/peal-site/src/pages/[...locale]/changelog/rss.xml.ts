import rss from "@astrojs/rss";
import type { APIRoute, GetStaticPaths } from "astro";
import { getCollection } from "astro:content";
import { getRelativeLocaleUrl } from "astro:i18n";

import { loadBuildShipped } from "../../../changelog/load.ts";
import { feedItems, feedSite, pageEntries } from "../../../changelog/page.ts";
import { localePaths, pageLocale } from "../../../i18n/locales.ts";
import { messages } from "../../../i18n/messages.ts";

// The changelog's entries as an RSS feed, one per language:
// /changelog/rss.xml and /<locale>/changelog/rss.xml.

export const getStaticPaths = (() => localePaths()) satisfies GetStaticPaths;

export const GET: APIRoute = async (context) => {
  const locale = pageLocale(context.params["locale"]);
  const t = messages(locale).changelog;

  const entries = pageEntries(
    await getCollection("changelog"),
    locale,
    loadBuildShipped()
  );

  return await rss({
    customData: `<language>${locale}</language>`,
    description: t.description,
    items: feedItems(
      entries,
      getRelativeLocaleUrl(locale, "changelog"),
      (entry) => entry.rendered?.html
    ),
    site: feedSite(context.site),
    title: `${t.title} · Peal`,
    // The items link to anchors of the page, which a slash would break.
    trailingSlash: false,
  });
};
