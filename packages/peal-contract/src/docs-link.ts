import * as OpenApi from "effect/http-api/OpenApi";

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

/** OpenAPI annotations for an endpoint's summary, description, and optional operation identifier. */
export const endpointDocs = (summary: string, description: string, identifier?: string) =>
  OpenApi.annotations({
    ...(identifier === undefined ? {} : { identifier }),
    summary,
    description,
  });

/** OpenAPI annotations for an API group's external docs link and optional title/description. */
export const groupDocs = (
  page: string,
  docsDescription: string,
  meta?: { readonly title?: string; readonly description?: string },
) =>
  OpenApi.annotations({
    ...(meta?.title === undefined ? {} : { title: meta.title }),
    ...(meta?.description === undefined ? {} : { description: meta.description }),
    externalDocs: docsLink(page, docsDescription),
  });
