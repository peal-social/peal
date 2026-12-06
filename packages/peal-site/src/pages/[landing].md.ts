import type { APIRoute, GetStaticPaths } from "astro";

import {
  landingPageMarkdown,
  landingSlugOf,
  landingSlugs,
} from "../landing-pages.ts";
import { siteOriginOf } from "../machine-readable.ts";

export const getStaticPaths = (() =>
  landingSlugs.map((landing) => ({
    params: { landing },
  }))) satisfies GetStaticPaths;

export const GET: APIRoute = (context) => {
  const slug = landingSlugOf(context.params["landing"]);

  if (slug === undefined) {
    return new Response("Not found", { status: 404 });
  }

  return new Response(landingPageMarkdown(slug, siteOriginOf(context.site)), {
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
};
