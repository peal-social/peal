import type { APIRoute } from "astro";

import { apiCatalogJson, siteOriginOf } from "../../machine-readable.ts";

export const GET: APIRoute = (context) =>
  new Response(apiCatalogJson(siteOriginOf(context.site)), {
    headers: { "content-type": "application/linkset+json; charset=utf-8" },
  });
