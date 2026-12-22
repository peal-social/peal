import type { APIRoute } from "astro";

import { renderApiReferenceIndex } from "../../lib/docs-markdown.ts";
import { markdownResponse } from "../../lib/text-response.ts";

export const GET: APIRoute = () => markdownResponse(renderApiReferenceIndex());
