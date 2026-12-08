import { rawPathRefused } from "../server/raw-path.ts";
import { refused } from "./guard.ts";

export interface BlogWorkerEnv {
  readonly CF_ACCESS_REQUIRED?: string;
}

export interface WorkerExecutionContext {
  readonly waitUntil?: (promise: Promise<void>) => void;
}

export type BlogUpstreamFetch<Env = BlogWorkerEnv> = (
  request: Request,
  env: Env,
  ctx: WorkerExecutionContext
) => Response | Promise<Response>;

const securityHeaders = {
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
} as const;

const stampSecurityHeaders = (response: Response): Response => {
  const headers = new Headers(response.headers);

  for (const [key, value] of Object.entries(securityHeaders)) {
    headers.set(key, value);
  }

  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
};

/**
 * Extracts the raw request target (path + query) from `request.url` before
 * `new URL()` normalizes dot segments or backslashes.
 */
export const rawTargetOf = (url: string): string => {
  const schemeIdx = url.indexOf("://");

  if (schemeIdx === -1) {
    return url;
  }

  const slashIdx = url.indexOf("/", schemeIdx + 3);

  return slashIdx === -1 ? "/" : url.slice(slashIdx);
};

const isProtectedEmDashPath = (pathname: string): boolean => {
  if (pathname !== "/_emdash" && !pathname.startsWith("/_emdash/")) {
    return false;
  }

  if (
    pathname === "/_emdash/api/health" ||
    pathname.startsWith("/_emdash/api/media/file/")
  ) {
    return false;
  }

  return true;
};

/**
 * Wraps Astro's Cloudflare Worker fetch handler with Peal's raw-path guard
 * (matching `server/serve.ts`), defense-in-depth Cloudflare Access header
 * enforcement on `/_emdash*` admin/API paths, and security response headers.
 */
export const wrapBlogFetch =
  <Env extends BlogWorkerEnv>(upstream: BlogUpstreamFetch<Env>) =>
  async (
    request: Request,
    env: Env,
    ctx: WorkerExecutionContext
  ): Promise<Response> => {
    if (rawPathRefused(rawTargetOf(request.url))) {
      return stampSecurityHeaders(
        new Response("Not found", {
          headers: { "content-type": "text/plain; charset=utf-8" },
          status: 404,
        })
      );
    }

    const { pathname } = new URL(request.url);

    if (refused(pathname, "/blog")) {
      return stampSecurityHeaders(
        new Response("Not found", {
          headers: { "content-type": "text/plain; charset=utf-8" },
          status: 404,
        })
      );
    }

    if (
      env.CF_ACCESS_REQUIRED === "true" &&
      isProtectedEmDashPath(pathname) &&
      (request.headers.get("cf-access-jwt-assertion")?.trim() ?? "") === ""
    ) {
      return stampSecurityHeaders(
        new Response("Forbidden", {
          headers: { "content-type": "text/plain; charset=utf-8" },
          status: 403,
        })
      );
    }

    const response = await upstream(request, env, ctx);

    return stampSecurityHeaders(response);
  };
