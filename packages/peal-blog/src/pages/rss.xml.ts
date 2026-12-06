import type { APIRoute } from "astro";

import { serverSettings } from "../config.ts";
import { editorialGuides } from "../guides.ts";
import { publishedPostsForSeo } from "../posts.ts";
import { blogRssXml } from "../seo.ts";

export const GET: APIRoute = async () => {
  const settings = serverSettings();
  const posts = await publishedPostsForSeo();
  const guides = [...editorialGuides("en"), ...editorialGuides("fr")];

  const xml = blogRssXml({
    base: import.meta.env.BASE_URL,
    guides,
    posts,
    site: settings.site,
  });

  return new Response(xml, {
    headers: {
      "cache-control": "public, max-age=300",
      "content-type": "application/rss+xml; charset=utf-8",
    },
  });
};
