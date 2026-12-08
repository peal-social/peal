/**
 * Security and agent-discovery headers for Peal's Cloudflare Workers static
 * assets (`_headers` syntax) and Worker responses, maintaining parity with
 * `stages/app/docker/config/static/default.conf`.
 */

export const strictTransportSecurity = "max-age=63072000; includeSubDomains";

export const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": strictTransportSecurity,
} as const;

export const globalLinkHeader =
  '</llms.txt>; rel="describedby"; type="text/markdown", </.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"';

const linkWithAlternate = (markdownPath: string): string =>
  `<${markdownPath}>; rel="alternate"; type="text/markdown", ${globalLinkHeader}`;

const securityHeaderLines = [
  `  X-Content-Type-Options: ${securityHeaders["X-Content-Type-Options"]}`,
  `  Referrer-Policy: ${securityHeaders["Referrer-Policy"]}`,
  `  Strict-Transport-Security: ${securityHeaders["Strict-Transport-Security"]}`,
];

/**
 * `_headers` rules for `peal-site` on Cloudflare Workers Static Assets.
 * Uses `! Link` on page-specific rules so Cloudflare replaces the inherited
 * `/*` Link header instead of emitting duplicate discovery links.
 */
export const siteHeaders: string = [
  "/*",
  ...securityHeaderLines,
  `  Link: ${globalLinkHeader}`,
  "",
  "/",
  "  ! Link",
  `  Link: ${linkWithAlternate("/index.md")}`,
  "",
  "/pricing",
  "  ! Link",
  `  Link: ${linkWithAlternate("/pricing.md")}`,
  "",
  "/pricing/",
  "  ! Link",
  `  Link: ${linkWithAlternate("/pricing.md")}`,
  "",
  "/agents",
  "  ! Link",
  `  Link: ${linkWithAlternate("/agents.md")}`,
  "",
  "/agents/",
  "  ! Link",
  `  Link: ${linkWithAlternate("/agents.md")}`,
  "",
  "/.well-known/api-catalog",
  "  Content-Type: application/linkset+json",
  "  Access-Control-Allow-Origin: *",
  "",
  "/*.md",
  "  Content-Type: text/markdown; charset=utf-8",
  "",
  "/_astro/*",
  "  Cache-Control: public, max-age=31536000, immutable",
  "",
].join("\n");

/**
 * `_headers` rules for `peal-docs` static assets on Cloudflare Workers.
 * Applied to static-layer responses (assets exempted from `runWorkerFirst`),
 * while `DocsWorker.ts` stamps the same security headers on Worker responses.
 */
export const docsStaticHeaders: string = [
  "/*",
  ...securityHeaderLines,
  "  Vary: Accept",
  `  Link: ${globalLinkHeader}`,
  "",
  "/.well-known/api-catalog",
  '  Content-Type: application/linkset+json; profile="https://www.rfc-editor.org/info/rfc9727"',
  "  Access-Control-Allow-Origin: *",
  "",
  "/.well-known/ai-catalog.json",
  "  Access-Control-Allow-Origin: *",
  "",
  "/.well-known/ard.json",
  "  Access-Control-Allow-Origin: *",
  "",
  "/*.md",
  "  Content-Type: text/markdown; charset=utf-8",
  "",
  "/*.mdx",
  "  Content-Type: text/markdown; charset=utf-8",
  "",
  "/*.txt",
  "  Content-Type: text/plain; charset=utf-8",
  "",
  "/_astro/*",
  "  Cache-Control: public, max-age=31536000, immutable",
  "",
].join("\n");
