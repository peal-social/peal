import type { APIRoute } from "astro";
import type { CollectionEntry } from "astro:content";
import { getCollection } from "astro:content";

import {
  absolutizeDocsLinks,
  cleanRawMarkdown,
} from "../../lib/agent-markdown.ts";
import { formatIsoDate, SITE_ORIGIN } from "../../lib/site-content.ts";
import { markdownResponse } from "../../lib/text-response.ts";

interface BlogMarkdownProps {
  readonly entry: CollectionEntry<"blog">;
}

export const getStaticPaths = async () => {
  const rawEntries = await getCollection("blog");
  const entries = rawEntries.filter((entry) => entry.data.draft !== true);

  return entries.map((entry) => ({
    params: { slug: entry.id },
    props: { entry },
  }));
};

export const GET: APIRoute<BlogMarkdownProps> = ({ props }) => {
  const { entry } = props;

  const content = [
    `> Documentation Index: ${SITE_ORIGIN}/llms.txt`,
    `> Canonical URL: ${SITE_ORIGIN}/blog/${entry.id}`,
    `> Published: ${formatIsoDate(entry.data.publishedAt)} · Category: ${entry.data.category}`,
    "",
    `# ${entry.data.title}`,
    "",
    `> ${entry.data.description}`,
    "",
    absolutizeDocsLinks(cleanRawMarkdown(entry.body ?? ""), SITE_ORIGIN),
    "",
  ].join("\n");

  return markdownResponse(content);
};
