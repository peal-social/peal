import { globalLinkHeader, securityHeaders } from "./Headers.ts";

/**
 * Edge Cloudflare Worker helpers for `peal-docs`:
 * - Blocks host-config files (`/_headers`, `/_redirects`, `/vercel.json`, `/blume-redirects.json`) with 404.
 * - Stamps security headers (`X-Content-Type-Options`, `Referrer-Policy`, `Strict-Transport-Security`)
 *   on every Worker-produced response.
 * - Negotiates `Accept: text/markdown` on static docs stages (sandbox) with `Vary: Accept`,
 *   `X-Markdown-Tokens`, and `Link` headers (matching `stages/app/docker/config/docs/serve.ts`).
 */

export const blockedInternalPaths: ReadonlySet<string> = new Set([
  "/_headers",
  "/_redirects",
  "/vercel.json",
  "/blume-redirects.json",
]);

export interface AssetsBinding {
  readonly fetch: (input: Request | string | URL, init?: RequestInit) => Promise<Response>;
}

export interface DocsStaticEnv {
  readonly ASSETS: AssetsBinding;
}

const parseQuality = (params: ReadonlyArray<string>): number => {
  for (const param of params) {
    const trimmed = param.trim().toLowerCase();
    if (trimmed.startsWith("q=")) {
      const value = Number(trimmed.slice(2));
      return Number.isFinite(value) && value >= 0 && value <= 1 ? value : 0;
    }
  }
  return 1;
};

/** Whether the request's `Accept` header prefers Markdown (`text/markdown` or `text/x-markdown`). */
export const prefersMarkdown = (accept: string | null): boolean => {
  if (accept === null || accept.trim() === "") return false;
  let markdownQ = -1;
  let htmlQ = -1;

  for (const part of accept.split(",")) {
    const [rawType, ...params] = part.trim().split(";");
    const type = rawType?.trim().toLowerCase() ?? "";
    if (type === "") continue;
    const q = parseQuality(params);
    if (type === "text/markdown" || type === "text/x-markdown") {
      markdownQ = Math.max(markdownQ, q);
    } else if (type === "text/html") {
      htmlQ = Math.max(htmlQ, q);
    }
  }

  return markdownQ > 0 && markdownQ >= htmlQ;
};

/** Maps a clean docs route path to its prerendered `.md` mirror, or undefined for non-HTML paths. */
export const markdownPathFor = (pathname: string): string | undefined => {
  if (
    pathname.startsWith("/_astro/") ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/.well-known/") ||
    pathname === "/llms.txt" ||
    pathname === "/llms-full.txt" ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    pathname.includes("..")
  ) {
    return undefined;
  }

  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/u, "") : pathname;
  if (trimmed === "/") return "/index.md";
  if (/\.[a-z0-9]+$/iu.test(trimmed)) return undefined;
  return `${trimmed}.md`;
};

export const docsLinkHeaderOf = (pathname: string): string => {
  const md = markdownPathFor(pathname);
  return md === undefined
    ? globalLinkHeader
    : `<${md}>; rel="alternate"; type="text/markdown", ${globalLinkHeader}`;
};

export const estimateMarkdownTokens = (markdown: string): number =>
  Math.max(1, Math.ceil(markdown.length / 4));

/** Clones a Response and stamps Peal's security headers onto it. */
export const withSecurityHeaders = (
  response: Response,
  extra?: Readonly<Record<string, string>>,
): Response => {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(securityHeaders)) {
    headers.set(key, value);
  }
  if (extra !== undefined) {
    for (const [key, value] of Object.entries(extra)) {
      headers.set(key, value);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

/** Handler for static-only docs stages (e.g. sandbox) running behind Cloudflare Workers Assets. */
export const handleDocsStatic = async (request: Request, env: DocsStaticEnv): Promise<Response> => {
  const url = new URL(request.url);
  if (blockedInternalPaths.has(url.pathname)) {
    return withSecurityHeaders(new Response("Not found\n", { status: 404 }));
  }

  const mdPath =
    (request.method === "GET" || request.method === "HEAD") &&
    prefersMarkdown(request.headers.get("accept"))
      ? markdownPathFor(url.pathname)
      : undefined;

  if (mdPath !== undefined) {
    const mdUrl = new URL(url.toString());
    mdUrl.pathname = mdPath;
    const mdResponse = await env.ASSETS.fetch(new Request(mdUrl.toString(), { method: "GET" }));
    if (mdResponse.ok) {
      const markdown = await mdResponse.text();
      return withSecurityHeaders(
        new Response(request.method === "HEAD" ? null : markdown, {
          status: 200,
          headers: {
            "content-type": "text/markdown; charset=utf-8",
            "x-markdown-tokens": String(estimateMarkdownTokens(markdown)),
          },
        }),
        {
          Vary: "Accept",
          Link: docsLinkHeaderOf(url.pathname),
        },
      );
    }
  }

  const assetResponse = await env.ASSETS.fetch(request);
  return withSecurityHeaders(assetResponse, {
    Vary: "Accept",
    Link: docsLinkHeaderOf(url.pathname),
  });
};
