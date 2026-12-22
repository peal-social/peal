import type { APIRoute } from "astro";
import type { CollectionEntry } from "astro:content";
import { getCollection } from "astro:content";

import { renderDocMarkdown } from "../../lib/docs-markdown.ts";
import { markdownResponse } from "../../lib/text-response.ts";

interface DocMarkdownProps {
  readonly entry: CollectionEntry<"docs">;
}

export const getStaticPaths = async () => {
  const entries = await getCollection("docs", (entry) => entry.id !== "index");

  return entries.map((entry) => ({
    params: { slug: entry.id },
    props: { entry },
  }));
};

export const GET: APIRoute<DocMarkdownProps> = ({ props }) =>
  markdownResponse(renderDocMarkdown(props.entry));
