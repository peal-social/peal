import { defineMiddleware } from "astro:middleware";

import { serverSettings } from "../config.ts";
import { refused } from "../guard.ts";
import { imageRefused } from "../image-request.ts";
import { blogLinkHeader } from "../seo.ts";
import { recordBlogRequest } from "../telemetry.ts";

const notFound = () =>
  new Response("Not found", {
    headers: { "content-type": "text/plain; charset=utf-8" },
    status: 404,
  });

const attachDiscoveryLink = (
  pathname: string,
  response: Response
): Response => {
  const contentType = response.headers.get("content-type") ?? "";

  if (response.status !== 200 || !contentType.includes("text/html")) {
    return response;
  }

  const trimmed = pathname.replaceAll(/\/+$/gu, "");

  const isRootOrLocale =
    trimmed === "" ||
    trimmed === "/blog" ||
    trimmed === "/blog/fr" ||
    trimmed === "/fr";

  const markdownPath = isRootOrLocale ? undefined : `${trimmed}.md`;
  const headers = new Headers(response.headers);

  headers.append("Link", blogLinkHeader(serverSettings().site, markdownPath));

  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
};

// Registered ahead of EmDash's middleware (see astro.config.ts), so a path
// the blog refuses never reaches EmDash's runtime, auth or routes, and an
// image request Astro would not build never reaches sharp.
export const onRequest = defineMiddleware(async (context, proceed) => {
  const started = Date.now();
  const { pathname } = context.url;
  const { method } = context.request;

  if (
    refused(pathname, import.meta.env.BASE_URL) ||
    imageRefused(context.url, import.meta.env.BASE_URL)
  ) {
    const response = notFound();

    recordBlogRequest(method, pathname, response.status, Date.now() - started);

    return response;
  }

  try {
    const rawResponse = await proceed();
    const response = attachDiscoveryLink(pathname, rawResponse);

    recordBlogRequest(method, pathname, response.status, Date.now() - started);

    return response;
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? `${error.name}: ${error.message}`.slice(0, 300)
        : "Unhandled error";

    recordBlogRequest(method, pathname, 500, Date.now() - started, message);

    throw error;
  }
});
