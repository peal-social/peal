import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import type { APIRoute, GetStaticPaths } from "astro";

import { resolveRepoFile } from "../../lib/site-content.ts";
import { markdownResponse } from "../../lib/text-response.ts";

interface ReferenceMarkdownProps {
  readonly content: string;
}

export const getStaticPaths: GetStaticPaths = () => {
  const referencesDir = resolveRepoFile(
    "packages/skills/skills/peal/references"
  );

  return readdirSync(referencesDir)
    .filter((file) => file.endsWith(".md"))
    .toSorted((left, right) => left.localeCompare(right))
    .map((file) => ({
      params: { ref: file.slice(0, -3) },
      props: {
        content: readFileSync(path.join(referencesDir, file), "utf-8"),
      },
    }));
};

export const GET: APIRoute<ReferenceMarkdownProps> = ({ props }) =>
  markdownResponse(props.content);
