import type { APIRoute, GetStaticPaths } from "astro";
import { getCollection } from "astro:content";

import { renderSectionIndex } from "../../../lib/docs-markdown.ts";
import { docsNav } from "../../../lib/docs-nav.ts";
import { plainTextResponse } from "../../../lib/text-response.ts";

export const getStaticPaths: GetStaticPaths = () =>
  docsNav.map((tab) => ({ params: { section: tab.id } }));

export const GET: APIRoute = async ({ params }) => {
  const tab = docsNav.find((candidate) => candidate.id === params["section"]);

  if (tab === undefined) {
    return new Response(null, { status: 404 });
  }

  return plainTextResponse(
    renderSectionIndex(tab, await getCollection("docs"))
  );
};
