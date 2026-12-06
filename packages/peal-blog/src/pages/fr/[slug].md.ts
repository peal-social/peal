import type { APIRoute } from "astro";

import { serverSettings } from "../../config.ts";
import { findPost } from "../../posts.ts";
import { canonicalBlogUrl, portableTextToMarkdown } from "../../seo.ts";

export const GET: APIRoute = async ({ params }) => {
  const found = await findPost(params["slug"], "fr");

  if (found === undefined) {
    return new Response("Not found", { status: 404 });
  }

  const { data } = found.entry;
  const slug = data.slug ?? data.id;

  const canonicalUrl = canonicalBlogUrl(
    serverSettings().site,
    import.meta.env.BASE_URL,
    "fr",
    slug
  );

  const published = (data.publishedAt ?? data.createdAt)
    .toISOString()
    .slice(0, 10);

  const updated = data.updatedAt.toISOString().slice(0, 10);

  const markdown = [
    `# ${data.title}`,
    "",
    ...(data.excerpt === undefined ? [] : [`> ${data.excerpt}`, ""]),
    `Canonical URL: ${canonicalUrl}`,
    `Published: ${published} · Updated: ${updated}`,
    "",
    portableTextToMarkdown(data.body ?? []),
    "",
  ].join("\n");

  return new Response(markdown, {
    headers: {
      "cache-control": "public, max-age=300",
      "content-type": "text/markdown; charset=utf-8",
    },
  });
};
