import type { APIRoute } from "astro";
import type { CollectionEntry } from "astro:content";

import { renderDocMarkdown } from "../../lib/docs-markdown.ts";
import { markdownResponse } from "../../lib/text-response.ts";

interface DocMarkdownProps {
  readonly entry: CollectionEntry<"docs">;
}

export { getStaticPaths } from "../../lib/docs-paths.ts";

export const GET: APIRoute<DocMarkdownProps> = ({ props }) =>
  markdownResponse(renderDocMarkdown(props.entry));
