// Peal's TypeScript SDK: the `Peal` class and the types hey api generates
// from the public API's document (`src/generated/`, never edited by hand),
// `createPeal`, which sets a `Peal` up with an API key, and the helpers
// written beside it. Each export is named, so the generated per-group
// classes (`Posts`, `Media`…) stay out of the way of the schema types.
export type * from "./generated/types.gen.ts";

export type { Options } from "./generated/sdk.gen.ts";

export { Peal } from "./generated/sdk.gen.ts";

export { type ApiKey } from "./api-key.ts";

export {
  createPeal,
  defaultBaseUrl,
  defaultMaxRetries,
  defaultTimeoutMs,
  type PealOptions,
} from "./client.ts";

export { type PealDebugEntry } from "./debug.ts";

export { apiVersion } from "./generated/version.ts";

export { sdkVersion } from "./version.ts";

export { PealError } from "./peal-error.ts";

export { PealApiError, type PealApiErrorDetails } from "./peal-api-error.ts";

export { PealConnectionError } from "./peal-connection-error.ts";

export { PealTimeoutError } from "./peal-timeout-error.ts";

export { waitForMedia, type WaitForMediaOptions } from "./media.ts";

export {
  MediaWaitError,
  type MediaWaitErrorCode,
  type MediaWaitErrorDetails,
} from "./media-wait-error.ts";

export {
  uploadMedia,
  type UploadMediaOptions,
  type UploadMediaSource,
  type UploadProgress,
} from "./upload.ts";

export {
  UploadMediaError,
  type UploadMediaErrorCode,
  type UploadMediaErrorDetails,
} from "./upload-media-error.ts";

export {
  collectAll,
  type CollectAllOptions,
  type ListPage,
  type PageAnswer,
  type PageDataOf,
  type PageItemOf,
  type PageOf,
  type PageQuery,
  paginate,
  paginatePages,
  type PaginateOptions,
} from "./paginate.ts";

export {
  type AnyWebhookEvent,
  defaultWebhookTolerance,
  type HeadersReadByName,
  type JsonValue,
  type SignedWebhookHeaders,
  signWebhook,
  type SignWebhookOptions,
  type VerifyWebhookOptions,
  verifyWebhook,
  type WebhookEventOf,
  type WebhookHeaders,
} from "./webhooks.ts";

export {
  WebhookVerificationError,
  type WebhookVerificationErrorCode,
} from "./webhook-verification-error.ts";
