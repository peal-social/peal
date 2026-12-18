import type { APIRoute } from "astro";
import type { CollectionEntry } from "astro:content";
import { getCollection } from "astro:content";

import { cleanRawMarkdown, SITE_ORIGIN } from "../../lib/site-content.ts";

interface DocMarkdownProps {
  readonly entry: CollectionEntry<"docs">;
}

export const getStaticPaths = async () => {
  const entries = await getCollection("docs");

  return entries.map((entry) => ({
    params: { slug: entry.id },
    props: { entry },
  }));
};

export const GET: APIRoute<DocMarkdownProps> = ({ props }) => {
  const { entry } = props;

  const content = [
    `> Documentation Index: ${SITE_ORIGIN}/llms.txt`,
    `> Canonical URL: ${SITE_ORIGIN}/docs/${entry.id}`,
    "",
    `# ${entry.data.title}`,
    "",
    `> ${entry.data.description}`,
    "",
    cleanRawMarkdown(entry.body ?? ""),
    "",
  ].join("\n");

  return new Response(content, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
    },
  });
};
