import type { APIRoute } from "astro";

import { SITE_ORIGIN } from "../lib/site-content.ts";
import { plainTextResponse } from "../lib/text-response.ts";

const ALLOWED_CRAWLERS = [
  "Googlebot",
  "Bingbot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "GPTBot",
  "Claude-SearchBot",
  "Claude-User",
  "ClaudeBot",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot",
  "Applebot-Extended",
  "DuckAssistBot",
  "Amazonbot",
  "Meta-ExternalAgent",
  "Meta-ExternalFetcher",
] as const;

export const GET: APIRoute = ({ site }) => {
  const siteUrl = site ?? new URL(SITE_ORIGIN);

  if (siteUrl.hostname !== "peal.social") {
    return plainTextResponse("User-agent: *\nDisallow: /\n");
  }

  return plainTextResponse(
    [
      `# Peal (${SITE_ORIGIN})`,
      `# llms.txt: ${SITE_ORIGIN}/llms.txt`,
      "",
      ...ALLOWED_CRAWLERS.map((agent) => `User-agent: ${agent}`),
      "Allow: /",
      "Disallow: /dev/",
      "",
      "User-agent: *",
      "Content-Signal: search=yes, ai-input=yes, ai-train=yes",
      "Allow: /",
      "Disallow: /dev/",
      "",
      `Sitemap: ${SITE_ORIGIN}/sitemap-index.xml`,
      "",
    ].join("\n")
  );
};
