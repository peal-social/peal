import type { APIRoute } from "astro";

import { siteOriginOf } from "../machine-readable.ts";
import { platformSpecsMarkdown } from "../platform-specs.ts";

export const GET: APIRoute = ({ site }) =>
  new Response(platformSpecsMarkdown(siteOriginOf(site)), {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
    },
  });
