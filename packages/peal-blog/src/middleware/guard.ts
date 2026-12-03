import { defineMiddleware } from "astro:middleware";

import { refused } from "../guard.ts";
import { imageRefused } from "../image-request.ts";
import { recordBlogRequest } from "../telemetry.ts";

const notFound = () =>
  new Response("Not found", {
    headers: { "content-type": "text/plain; charset=utf-8" },
    status: 404,
  });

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
    const response = await proceed();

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
