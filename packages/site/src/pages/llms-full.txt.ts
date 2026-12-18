import type { APIRoute } from "astro";
import { getCollection } from "astro:content";

import {
  cleanRawMarkdown,
  formatIsoDate,
  SITE_ORIGIN,
} from "../lib/site-content.ts";

export const GET: APIRoute = async () => {
  const [docs, blog, changelog] = await Promise.all([
    getCollection("docs"),
    getCollection("blog"),
    getCollection("changelog"),
  ]);

  const sortedDocs = [...docs].toSorted(
    (left, right) => left.data.order - right.data.order
  );

  const sortedBlog = blog
    .filter((entry) => entry.data.draft !== true)
    .toSorted(
      (left, right) =>
        right.data.publishedAt.getTime() - left.data.publishedAt.getTime()
    );

  const sortedChangelog = [...changelog].toSorted(
    (left, right) =>
      right.data.publishedAt.getTime() - left.data.publishedAt.getTime()
  );

  const sections: string[] = [
    "# Peal V2 — Full Documentation & Editorial Corpus",
    "",
    `> Documentation Index: ${SITE_ORIGIN}/llms.txt`,
    "> Remote MCP: https://api.peal.social/api/mcp · OpenAPI 3.1: https://api.peal.social/openapi.json",
    "> Ads Safety Invariant: AI agents may only call ProposeAdChange; ApproveAdChange and RollbackAdChange require a human workspace-owner browser session (403 HumanSessionRequired).",
    "",
  ];

  for (const entry of sortedDocs) {
    sections.push(
      "---",
      "",
      `<!-- Source: ${SITE_ORIGIN}/docs/${entry.id}.md -->`,
      `# ${entry.data.title}`,
      "",
      `> ${entry.data.description}`,
      "",
      cleanRawMarkdown(entry.body ?? ""),
      ""
    );
  }

  for (const entry of sortedChangelog) {
    sections.push(
      "---",
      "",
      `<!-- Source: ${SITE_ORIGIN}/changelog/${entry.id}.md -->`,
      `# Changelog ${entry.data.version}: ${entry.data.title}`,
      "",
      `> Released ${formatIsoDate(entry.data.publishedAt)} · Surfaces: ${entry.data.surfaces.join(", ")}`,
      "",
      entry.data.summary,
      "",
      cleanRawMarkdown(entry.body ?? ""),
      ""
    );
  }

  for (const entry of sortedBlog) {
    sections.push(
      "---",
      "",
      `<!-- Source: ${SITE_ORIGIN}/blog/${entry.id}.md -->`,
      `# Blog: ${entry.data.title}`,
      "",
      `> Published ${formatIsoDate(entry.data.publishedAt)} · Category: ${entry.data.category} · Tags: ${entry.data.tags.join(", ")}`,
      "",
      cleanRawMarkdown(entry.body ?? ""),
      ""
    );
  }

  return new Response(sections.join("\n"), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
};
