import type { APIRoute, GetStaticPaths } from "astro";

import { siteOriginOf } from "../../machine-readable.ts";
import {
  platformBySlug,
  platformPageMarkdown,
  platformSlugs,
} from "../../platform-pages.ts";

export const getStaticPaths = (() =>
  platformSlugs.map((platform) => ({
    params: { platform },
  }))) satisfies GetStaticPaths;

export const GET: APIRoute = (context) => {
  const platform = platformBySlug(context.params["platform"]);

  if (platform === undefined) {
    return new Response("Not found", { status: 404 });
  }

  return new Response(
    platformPageMarkdown(platform, siteOriginOf(context.site)),
    { headers: { "content-type": "text/markdown; charset=utf-8" } }
  );
};
