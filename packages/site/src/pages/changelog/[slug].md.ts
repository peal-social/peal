import type { APIRoute } from "astro";
import type { CollectionEntry } from "astro:content";
import { getCollection } from "astro:content";

import {
  cleanRawMarkdown,
  formatIsoDate,
  SITE_ORIGIN,
} from "../../lib/site-content.ts";

interface ChangelogMarkdownProps {
  readonly entry: CollectionEntry<"changelog">;
}

export const getStaticPaths = async () => {
  const entries = await getCollection("changelog");

  return entries.map((entry) => ({
    params: { slug: entry.id },
    props: { entry },
  }));
};

export const GET: APIRoute<ChangelogMarkdownProps> = ({ props }) => {
  const { entry } = props;

  const content = [
    `> Documentation Index: ${SITE_ORIGIN}/llms.txt`,
    `> Canonical URL: ${SITE_ORIGIN}/changelog/${entry.id}`,
    `> Version: ${entry.data.version} · Released: ${formatIsoDate(entry.data.publishedAt)}`,
    "",
    `# ${entry.data.version} — ${entry.data.title}`,
    "",
    `> ${entry.data.summary}`,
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
