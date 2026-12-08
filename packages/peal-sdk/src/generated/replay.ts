// Written by scripts/generate.ts from the document's x-peal-replay: never edit it.

/**
 * The operations, as `METHOD /path/{template}`, that the server runs again
 * rather than answer from the first answer when they are sent again under
 * the same idempotency key, or that keep nothing for the key.
 */
export const notReplayed: ReadonlySet<string> = new Set([
  "POST /api/v1/connect/{platform}",
  "POST /api/v1/connect/{platform}/callback",
  "POST /api/v1/connect/{platform}/accounts",
  "POST /api/v1/connect/{platform}/secret",
  "POST /api/v1/connect-links",
  "POST /api/v1/media",
  "POST /api/v1/posts/bulk-import",
  "POST /api/v1/ads/preview",
  "POST /api/v1/webhooks",
  "POST /api/v1/webhooks/{webhookId}/rotate-secret",
]);
