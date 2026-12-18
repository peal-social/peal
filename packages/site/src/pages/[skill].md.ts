import { readFileSync } from "node:fs";

import type { APIRoute, GetStaticPaths } from "astro";

import { resolveRepoFile } from "../lib/site-content.ts";

// Dynamic kebab-case route emits `/SKILL.md` while satisfying `unicorn/filename-case`.
export const getStaticPaths: GetStaticPaths = () => [
  { params: { skill: "SKILL" } },
];

export const GET: APIRoute = () => {
  const content = readFileSync(
    resolveRepoFile("packages/skills/skills/peal/SKILL.md"),
    "utf-8"
  );

  return new Response(content, {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
    },
  });
};
