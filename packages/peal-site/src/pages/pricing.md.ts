import type { APIRoute } from "astro";

import { pricingMarkdown, siteOriginOf } from "../machine-readable.ts";

export const GET: APIRoute = (context) =>
  new Response(pricingMarkdown(siteOriginOf(context.site)), {
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
