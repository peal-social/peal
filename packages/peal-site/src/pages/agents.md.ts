import type { APIRoute } from "astro";

import { agentsMarkdown, siteOriginOf } from "../machine-readable.ts";

export const GET: APIRoute = (context) =>
  new Response(agentsMarkdown(siteOriginOf(context.site)), {
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
