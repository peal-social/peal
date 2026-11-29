import type { OpenApi } from "effect/http-api";

/** Where Peal's documentation lives. */
export const docsSite = "https://docs.peal.social";

/**
 * A link to a page of Peal's docs, for an endpoint's or a namespace's
 * `externalDocs`: `page` is its address on the docs site
 * (`/developers/posting/queues`), which peal-docs' tests check exists.
 */
export const docsLink = (
  page: string,
  description: string
): OpenApi.OpenAPISpecExternalDocs => ({
  description,
  url: `${docsSite}${page}`,
});
