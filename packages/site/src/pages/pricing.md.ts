import type { APIRoute } from "astro";

import { pricingMarkdown } from "../lib/pricing-markdown.ts";
import { SITE_ORIGIN } from "../lib/site-content.ts";
import { markdownResponse } from "../lib/text-response.ts";

export const GET: APIRoute = () =>
  markdownResponse(pricingMarkdown(SITE_ORIGIN));
