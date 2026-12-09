import type { OpenApi } from "effect/http-api";

/** Where Peal's documentation lives. */
export const docsSite = "https://docs.peal.social";

/**
 * A link to a page of Peal's docs, for an endpoint's or a namespace's
 * `externalDocs`: `page` is its address on the docs site
 * (`/peal-api/posting/queues`), which peal-docs' tests check exists.
 */
export const docsLink = (page: string, description: string): OpenApi.OpenAPISpecExternalDocs => ({
  description,
  url: `${docsSite}${page}`,
});

/**
 * A namespace's readable label, for its tag's `override`: the tag-label
 * extension the docs renderer reads. The tag's name stays the group
 * identifier, which is also each operationId's prefix.
 */
export const tagLabel = (label: string): Record<string, unknown> => ({ "x-displayName": label });
