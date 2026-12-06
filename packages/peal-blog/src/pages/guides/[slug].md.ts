import type { APIRoute } from "astro";

import { serverSettings } from "../../config.ts";
import { editorialGuideToMarkdown } from "../../editorial.ts";
import { findEditorialGuide } from "../../guides.ts";
import { canonicalBlogUrl } from "../../seo.ts";

export const GET: APIRoute = ({ params }) => {
  const guide = findEditorialGuide(params["slug"], "en");

  if (guide === undefined) {
    return new Response("Not found", { status: 404 });
  }

  const canonicalUrl = canonicalBlogUrl(
    serverSettings().site,
    import.meta.env.BASE_URL,
    "en",
    `guides/${guide.slug}`
  );

  return new Response(editorialGuideToMarkdown(guide, canonicalUrl), {
    headers: {
      "cache-control": "public, max-age=300",
      "content-type": "text/markdown; charset=utf-8",
    },
  });
};
