import type { APIRoute } from "astro";
import { getEntry } from "astro:content";

import { renderDocMarkdown } from "../lib/docs-markdown.ts";
import { markdownResponse } from "../lib/text-response.ts";

export const GET: APIRoute = async () => {
  const entry = await getEntry("docs", "index");

  if (entry === undefined) {
    throw new Error("Missing src/content/docs/index.mdx");
  }

  return markdownResponse(renderDocMarkdown(entry));
};
