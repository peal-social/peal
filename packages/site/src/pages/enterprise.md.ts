import type { APIRoute } from "astro";

import { enterpriseMarkdown } from "../lib/enterprise-markdown.ts";
import { SITE_ORIGIN } from "../lib/site-content.ts";
import { markdownResponse } from "../lib/text-response.ts";

export const GET: APIRoute = () =>
  markdownResponse(enterpriseMarkdown(SITE_ORIGIN));
