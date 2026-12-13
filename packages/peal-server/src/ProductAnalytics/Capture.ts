import * as API from "@distilled.cloud/core/api";
import * as S from "@distilled.cloud/core/schema-lite";
import type { PosthogOpContext, PosthogOpError } from "@distilled.cloud/posthog/Protocol";
import { PosthogProtocol } from "@distilled.cloud/posthog/Protocol";
import * as Retry from "@distilled.cloud/posthog/Retry";
import * as T from "@distilled.cloud/posthog/Traits";

export type CapturedPropertyValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | ReadonlyArray<CapturedPropertyValue>
  | { readonly [key: string]: CapturedPropertyValue };

/** One event as capture takes it. */
export interface CapturedEvent {
  readonly event: string;
  readonly distinct_id: string;
  readonly properties: Readonly<Record<string, CapturedPropertyValue>>;
  readonly timestamp: string;
  readonly uuid: string;
}

export interface CaptureBatchRequest {
  /** Unique per request, so PostHog can tell a retried request. */
  readonly requestId: string;
  /** When the request left, ISO 8601. */
  readonly sentAt: string;
  /** Who sends, `peal-server/<version>`. */
  readonly sdkInfo: string;
  /** Delivery attempt number (1-based), required by PostHog capture v1. */
  readonly attempt: string;
  readonly batch: ReadonlyArray<CapturedEvent>;
  readonly created_at: string;
}

/** What PostHog made of each event, by its uuid: `ok`, `drop` or `retry`. */
export interface CaptureBatchResponse {
  readonly results?: Readonly<Record<string, { readonly result: string }>>;
}

/**
 * PostHog's batch capture (capture v1, `POST /i/v1/analytics/events`), as
 * an operation on `@distilled.cloud/posthog`'s own protocol, retry and
 * telemetry: the SDK is generated from PostHog's management API, which has
 * no ingestion endpoint. The credentials are the project's token (sent as
 * a bearer token) and the ingestion host (`https://eu.i.posthog.com`).
 * This belongs in the SDK, as a hand-written spec there; until it is, it
 * is modelled here the way the SDK's generator writes an operation.
 */
export const captureBatch: API.OperationMethod<
  CaptureBatchRequest,
  CaptureBatchResponse,
  PosthogOpError,
  PosthogOpContext
> = API.make(() => ({
  // The SDK's schemas are untyped builders that the generator casts once,
  // as here: the interfaces above are what they read and write.
  input: S.Struct({
    requestId: S.String.pipe(T.Header("PostHog-Request-Id")),
    sentAt: S.String.pipe(T.Header("PostHog-Request-Timestamp")),
    sdkInfo: S.String.pipe(T.Header("PostHog-Sdk-Info")),
    attempt: S.String.pipe(T.Header("PostHog-Attempt")),
    batch: S.Array(S.Unknown),
    created_at: S.String,
  }).pipe(
    T.Http({ method: "POST", uri: "/i/v1/analytics/events", code: 200 }),
  ) as S.Schema<CaptureBatchRequest>,
  output: S.Struct({
    results: S.optional(S.Record(S.String, S.Struct({ result: S.String }))),
  }) as S.Schema<CaptureBatchResponse>,
  errors: [],
  protocol: PosthogProtocol,
  retry: Retry.Retry,
  span: "CaptureBatch",
}));
