import type { SocialPlatform } from "@peal/shared/Platforms";
import { validateTargetOptions } from "@peal/shared/PostText";
import type { TargetOptions } from "@peal/shared/TargetOptions";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import { isHttpClientError } from "effect/http/HttpClientError";
import type { HttpClientError } from "effect/http/HttpClientError";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { OutboundDnsLookupError } from "../../outbound/PublicHttp.ts";

export const SocialAdapterErrorKind = Schema.Literals([
  "auth_expired",
  "rate_limited",
  "content_rejected",
  "media_rejected",
  "pre_publish_error",
  "network_error",
  "verification_unconfirmed",
]);
export type SocialAdapterErrorKind = typeof SocialAdapterErrorKind.Type;

export class SocialAdapterError extends Schema.TaggedError<
  SocialAdapterError,
  { readonly brand: unique symbol }
>()("SocialAdapterError", {
  kind: SocialAdapterErrorKind,
  platform: Schema.String,
  reason: Schema.String,
}) {}

export interface SocialCredentials {
  readonly accessToken: Redacted.Redacted<string>;
  readonly externalAccountId: string;
  readonly handle: string;
  /** Optional PDS/host URL (used by Bluesky). */
  readonly serviceUrl?: string;
}

export interface SocialMediaAttachment {
  readonly altText?: string;
  readonly byteSize: number;
  readonly durationMs?: number;
  readonly mimeType: string;
  readonly url: string;
}

export interface SocialLinkCard {
  readonly description: string;
  readonly title: string;
  readonly url: string;
}

export interface PublishPostInput {
  /** Hard-blocks X posts/replies containing outbound links ($0.20/link post) on Peal Cloud. */
  readonly blockXLinkPosts?: boolean;
  /** Image to show as the cover of the video (YouTube thumbnail, Instagram Reel cover). */
  readonly coverMedia?: SocialMediaAttachment;
  readonly credentials: SocialCredentials;
  readonly firstComment?: string;
  readonly linkCard?: SocialLinkCard;
  readonly media: readonly SocialMediaAttachment[];
  readonly targetOptions: TargetOptions;
  readonly text: string;
  /** Additional thread segments (X threads, Bluesky/Threads chains). */
  readonly threadParts?: readonly string[];
  /** Owning workspace ID used to enforce tenant isolation on local media paths. */
  readonly workspaceId?: string;
  /** Explicit guardrail acknowledgment for non-cloud / BYO X App posts containing external links. */
  readonly xLinkGuardrailApproved?: boolean;
}

export interface PublishPostResult {
  readonly externalPostId: string;
  readonly firstCommentId?: string;
  readonly liveVerified: boolean;
  readonly mode: "direct" | "draftInbox";
  readonly permalink: string;
  readonly platform: SocialPlatform;
  readonly threadIds: readonly string[];
  readonly warnings: readonly string[];
}

export interface VerifyLiveOptions {
  readonly targetOptions?: TargetOptions;
}

export interface LiveVerificationResult {
  readonly externalPostId: string;
  /** True when the live platform state matches the user's requested visibility/delivery mode. */
  readonly matchesExpectedVisibility?: boolean;
  /** True when the platform is still processing the upload and verification should retry later. */
  readonly pendingProcessing?: boolean;
  readonly permalink?: string;
  readonly platform: SocialPlatform;
  readonly publiclyVisible: boolean;
  readonly reason?: string;
  readonly verified: boolean;
}

export const organicMetricFields = [
  "avgWatchTimeMs",
  "clicks",
  "comments",
  "completionRate",
  "impressions",
  "likes",
  "quotes",
  "reach",
  "saves",
  "shares",
  "views",
  "watchTimeMs",
] as const;
export type OrganicMetricField = (typeof organicMetricFields)[number];

export interface NativePostMetricRow {
  readonly avgWatchTimeMs?: number | null;
  /** The post's text as the network returns it, of any length. */
  readonly caption?: string | null;
  readonly clicks: number | null;
  readonly comments: number | null;
  readonly completionRate?: number | null;
  readonly externalPostId: string;
  /**
   * Fields the network reports but could not be read this time, so their `null` says nothing. The
   * count stored before stays.
   */
  readonly failedMetricFields?: readonly OrganicMetricField[];
  readonly impressions: number | null;
  readonly likes: number | null;
  readonly permalink: string;
  readonly platform: SocialPlatform;
  readonly publishedAtIso: string;
  readonly quotes?: number | null;
  readonly reach: number | null;
  readonly saves: number | null;
  readonly shares: number | null;
  readonly source: "native" | "peal";
  readonly views: number | null;
  readonly watchTimeMs?: number | null;
}

export interface RefreshedSocialProfile {
  readonly displayName: string;
  readonly handle: string;
}

export interface FetchNativePostsOptions {
  readonly onProfileRefreshed?: (profile: RefreshedSocialProfile) => void;
  readonly xAnalyticsOptIn?: boolean;
}

export interface SocialPlatformAdapter {
  readonly fetchNativePosts: (
    credentials: SocialCredentials,
    limit?: number,
    options?: FetchNativePostsOptions,
  ) => Effect.Effect<readonly NativePostMetricRow[], SocialAdapterError>;
  readonly platform: SocialPlatform;
  readonly publish: (
    input: PublishPostInput,
  ) => Effect.Effect<PublishPostResult, SocialAdapterError>;
  readonly verifyLive: (
    credentials: SocialCredentials,
    externalPostId: string,
    options?: VerifyLiveOptions,
  ) => Effect.Effect<LiveVerificationResult, SocialAdapterError>;
}

export interface SocialAdapterRegistryShape {
  readonly all: readonly SocialPlatformAdapter[];
  readonly get: (platform: SocialPlatform) => SocialPlatformAdapter;
}

/** Refuses settings the network can't take with this post, before anything goes out. */
export const requireValidOptions = (
  input: Pick<
    PublishPostInput,
    "firstComment" | "media" | "targetOptions" | "text" | "threadParts"
  >,
): Effect.Effect<void, SocialAdapterError> => {
  const { firstComment = "", media, targetOptions, text, threadParts = [] } = input;
  const issue = validateTargetOptions(targetOptions, {
    mediaTypes: media.map(({ mimeType }) => mimeType),
    partCount: 1 + threadParts.length + (firstComment.trim().length > 0 ? 1 : 0),
    text,
  })[0];

  return issue === undefined
    ? Effect.void
    : Effect.fail(
        new SocialAdapterError({
          kind: "content_rejected",
          platform: targetOptions.platform,
          reason: issue.message,
        }),
      );
};

/**
 * Registry providing all 8 Effect-native `@distilled.cloud/*` social platform adapters.
 */
export class SocialAdapterRegistry extends Context.Service<
  SocialAdapterRegistry,
  SocialAdapterRegistryShape
>()("Peal/SocialAdapterRegistry") {}

const STATUS_401_OR_403_RE = /\b(?:401|403)\b/u;
const STATUS_429_RE = /\b429\b/u;
const STATUS_400_OR_422_RE = /\b(?:400|422)\b/u;

export interface DistilledErrorLike {
  readonly _tag?: string | undefined;
  readonly body?: unknown;
  readonly code?: number | string | undefined;
  readonly detail?: string | undefined;
  readonly message?: string | undefined;
  readonly reason?: string | undefined;
  readonly status?: number | string | undefined;
  readonly statusCode?: number | undefined;
}

export type DistilledErrorInput =
  | string
  | number
  | boolean
  | bigint
  | symbol
  | Error
  | SocialAdapterError
  | DistilledErrorLike
  | null
  | undefined;

const StructuredDistilledErrorSchema = Schema.Struct({
  _tag: Schema.optional(Schema.String),
  body: Schema.optional(Schema.Unknown),
  code: Schema.optional(Schema.Union([Schema.Finite, Schema.String])),
  detail: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
  reason: Schema.optional(Schema.String),
  status: Schema.optional(Schema.Union([Schema.Finite, Schema.String])),
  statusCode: Schema.optional(Schema.Finite),
});

const DistilledBodyDetailsSchema = Schema.Struct({
  detail: Schema.optional(Schema.String),
  error: Schema.optional(
    Schema.Struct({
      errors: Schema.optional(
        Schema.Array(
          Schema.Struct({
            domain: Schema.optional(Schema.String),
            message: Schema.optional(Schema.String),
            reason: Schema.optional(Schema.String),
          }),
        ),
      ),
      message: Schema.optional(Schema.String),
      status: Schema.optional(Schema.String),
    }),
  ),
  message: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
});

const DISTILLED_TAG_KINDS: ReadonlyMap<string, SocialAdapterErrorKind> = new Map([
  ["BadGateway", "network_error"],
  ["BadRequest", "content_rejected"],
  ["Conflict", "content_rejected"],
  ["Forbidden", "auth_expired"],
  ["GatewayTimeout", "network_error"],
  ["InternalServerError", "network_error"],
  ["Locked", "network_error"],
  ["NotFound", "content_rejected"],
  ["PermissionDenied", "auth_expired"],
  ["ResourceExhausted", "rate_limited"],
  ["ServiceUnavailable", "network_error"],
  ["TooManyRequests", "rate_limited"],
  ["Unauthorized", "auth_expired"],
  ["UnprocessableEntity", "content_rejected"],
]);

const QUOTA_OR_RATE_LIMIT_NEEDLES = [
  "quotaexceeded",
  "quota exceeded",
  "exceeded your quota",
  "ratelimitexceeded",
  "userratelimitexceeded",
  "dailylimitexceeded",
  "uploadlimitexceeded",
  "rate limit",
  "too many requests",
  "toomanyrequests",
  "resource_exhausted",
] as const;

const FORBIDDEN_CONTENT_REJECTED_NEEDLES = [
  "duplicate content",
  "duplicate tweet",
  "duplicate post",
  "not allowed to create a tweet",
  "not allowed to reply",
  "restricted who can reply",
  "reply to this conversation is not allowed",
  "violates our rules",
  "community guidelines",
  "content policy",
  "automated spam",
] as const;

const collectBodyErrorParts = (
  parsedBody: typeof DistilledBodyDetailsSchema.Type,
): readonly string[] => {
  const nestedErrors = (parsedBody.error?.errors ?? []).flatMap((item) => [
    item.reason,
    item.message,
  ]);
  return [parsedBody.detail, parsedBody.message, parsedBody.error?.message, ...nestedErrors].filter(
    (part): part is string => part !== undefined && part.length > 0,
  );
};

const extractSemanticErrorText = (
  reason: string,
  structured: typeof StructuredDistilledErrorSchema.Type | undefined,
): string => {
  const parsedBody =
    structured?.body !== undefined
      ? Option.getOrUndefined(
          Schema.decodeUnknownOption(DistilledBodyDetailsSchema)(structured.body),
        )
      : undefined;
  const parts = [
    reason,
    ...(structured?.detail !== undefined ? [structured.detail] : []),
    ...(parsedBody !== undefined ? collectBodyErrorParts(parsedBody) : []),
  ];
  return parts.join(" ").toLowerCase();
};

const classifyForbiddenSemantics = (semanticLower: string): SocialAdapterErrorKind => {
  if (QUOTA_OR_RATE_LIMIT_NEEDLES.some((needle) => semanticLower.includes(needle))) {
    return "rate_limited";
  }
  if (FORBIDDEN_CONTENT_REJECTED_NEEDLES.some((needle) => semanticLower.includes(needle))) {
    return "content_rejected";
  }
  return "auth_expired";
};

const classifyByTag = (tag: string, semanticLower: string): SocialAdapterErrorKind | null => {
  const mapped = DISTILLED_TAG_KINDS.get(tag) ?? null;
  if (mapped === null) {
    return null;
  }
  if (tag === "Forbidden" || tag === "PermissionDenied") {
    return classifyForbiddenSemantics(semanticLower);
  }
  return mapped;
};

const classifyByStatus = (status: number, semanticLower: string): SocialAdapterErrorKind | null => {
  if (status === 401) {
    return "auth_expired";
  }
  if (status === 403) {
    return classifyForbiddenSemantics(semanticLower);
  }
  if (status === 429) {
    return "rate_limited";
  }
  if (status === 400 || status === 404 || status === 409 || status === 422) {
    return "content_rejected";
  }
  return null;
};

const classifyByMessage = (message: string): SocialAdapterErrorKind => {
  const lower = message.toLowerCase();

  if (
    STATUS_429_RE.test(lower) ||
    QUOTA_OR_RATE_LIMIT_NEEDLES.some((needle) => lower.includes(needle))
  ) {
    return "rate_limited";
  }

  if (
    (STATUS_401_OR_403_RE.test(lower) || lower.includes("forbidden")) &&
    FORBIDDEN_CONTENT_REJECTED_NEEDLES.some((needle) => lower.includes(needle))
  ) {
    return "content_rejected";
  }

  if (
    STATUS_401_OR_403_RE.test(lower) ||
    lower.includes("unauthorized") ||
    lower.includes("forbidden") ||
    lower.includes("access token") ||
    lower.includes("refresh token") ||
    lower.includes("token expired") ||
    lower.includes("token_expired") ||
    lower.includes("expired token") ||
    lower.includes("invalid token") ||
    lower.includes("invalid_token") ||
    lower.includes("token revoked") ||
    lower.includes("oauth")
  ) {
    return "auth_expired";
  }

  if (
    STATUS_400_OR_422_RE.test(lower) ||
    lower.includes("badrequest") ||
    lower.includes("unprocessable") ||
    lower.includes("invalid")
  ) {
    return "content_rejected";
  }

  return "network_error";
};

const formatFallbackValue = (error: DistilledErrorInput): string => {
  try {
    const serialized = JSON.stringify(error);
    if (serialized !== undefined && serialized.length > 0 && serialized !== "{}") {
      return serialized;
    }
  } catch {
    // Circular or non-JSON-serializable value; fall back below.
  }

  return "Unknown upstream adapter error";
};

/**
 * What went wrong with a request, without its address. Networks and storage sign the addresses files
 * go to, and members read failure reasons.
 */
export const describeHttpFailure = (error: HttpClientError): string => {
  const detail = error.reason.description ?? error.reason._tag;

  return error.response === undefined
    ? detail
    : `${detail} (HTTP ${String(error.response.status)})`;
};

const formatDistilledReason = (
  error: DistilledErrorInput,
  structured: typeof StructuredDistilledErrorSchema.Type | undefined,
): string => {
  if (Schema.is(Schema.String)(error)) {
    return error;
  }
  if (isHttpClientError(error)) {
    return describeHttpFailure(error);
  }

  if (structured !== undefined) {
    const tag = structured._tag;
    const detail = structured.message ?? structured.detail ?? structured.reason;
    if (tag !== undefined && detail !== undefined && detail.length > 0) {
      return `${tag}: ${detail}`;
    }
    if (detail !== undefined && detail.length > 0) {
      return detail;
    }
    if (tag !== undefined) {
      return tag;
    }
  }

  if (error instanceof Error) {
    return error.message;
  }

  return formatFallbackValue(error);
};

const NestedErrorCauseSchema = Schema.Struct({
  cause: Schema.optional(Schema.Unknown),
  reason: Schema.optional(Schema.Unknown),
});

/**
 * Returns `true` only when `err` (or its nested transport cause) is a pre-flight
 * `OutboundDnsLookupError`, proving no HTTP bytes were sent to the upstream platform.
 * Post-flight and redirect DNS lookup failures remain ambiguous `network_error`s.
 */
export const isPreFlightDnsLookupError = (error: DistilledErrorInput): boolean => {
  let current: unknown = error;
  for (let depth = 0; depth < 6; depth += 1) {
    if (Schema.is(OutboundDnsLookupError)(current)) {
      return current.phase === "pre_flight";
    }

    const nested = Option.getOrUndefined(
      Schema.decodeUnknownOption(NestedErrorCauseSchema)(current),
    );
    if (nested === undefined) {
      return false;
    }

    if (nested.cause !== undefined && Schema.is(OutboundDnsLookupError)(nested.cause)) {
      return nested.cause.phase === "pre_flight";
    }

    if (nested.reason !== undefined && !Schema.is(Schema.String)(nested.reason)) {
      current = nested.reason;
      continue;
    }

    if (nested.cause !== undefined) {
      current = nested.cause;
      continue;
    }

    return false;
  }

  return false;
};

const GRAPH_TOKEN_ERROR_CODES: ReadonlySet<number> = new Set([102, 190]);
/** "Invalid parameter": Meta's answer for a post or a metric that has no insights at all. */
const GRAPH_NO_INSIGHTS_ERROR_CODE = 100;

const GraphErrorSchema = Schema.Struct({
  body: Schema.Struct({ error: Schema.Struct({ code: Schema.Finite }) }),
});

export const classifyDistilledError = (
  platform: SocialPlatform,
  error: DistilledErrorInput,
): SocialAdapterError => {
  if (Schema.is(SocialAdapterError)(error)) {
    return error;
  }

  const structured = Option.getOrUndefined(
    Schema.decodeUnknownOption(StructuredDistilledErrorSchema)(error),
  );
  const reason = formatDistilledReason(error, structured);

  if (isPreFlightDnsLookupError(error)) {
    return new SocialAdapterError({ kind: "pre_publish_error", platform, reason });
  }

  const maybeGraphError = Schema.decodeUnknownOption(GraphErrorSchema)(error);
  if (
    Option.isSome(maybeGraphError) &&
    GRAPH_TOKEN_ERROR_CODES.has(maybeGraphError.value.body.error.code)
  ) {
    return new SocialAdapterError({ kind: "auth_expired", platform, reason });
  }

  const semanticLower = extractSemanticErrorText(reason, structured);

  const tagKind =
    structured?._tag !== undefined ? classifyByTag(structured._tag, semanticLower) : null;
  if (tagKind !== null) {
    return new SocialAdapterError({ kind: tagKind, platform, reason });
  }

  const statusCandidates = [structured?.status, structured?.statusCode, structured?.code];
  const statusCode = statusCandidates.find((value): value is number =>
    Schema.is(Schema.Finite)(value),
  );
  const statusKind = statusCode !== undefined ? classifyByStatus(statusCode, semanticLower) : null;
  if (statusKind !== null) {
    return new SocialAdapterError({ kind: statusKind, platform, reason });
  }

  return new SocialAdapterError({
    kind: classifyByMessage(semanticLower),
    platform,
    reason,
  });
};

/**
 * Downgrades an ambiguous `network_error` from a pre-publish step (media download, upload init,
 * container creation, transcoding status poll) into a safely retryable `pre_publish_error` so
 * `PostDispatchWorker` releases the publish fingerprint and retries instead of settling as
 * unrecoverable `unconfirmed`.
 */
export const asPrePublishError = (error: SocialAdapterError): SocialAdapterError =>
  error.kind === "network_error"
    ? new SocialAdapterError({
        kind: "pre_publish_error",
        platform: error.platform,
        reason: error.reason,
      })
    : error;

/**
 * Shared runner providing credentials + SSRF-guarded `HttpClient` to a `@distilled.cloud/*`
 * SDK call and mapping structured SDK errors through `classifyDistilledError`.
 */
export const runDistilled = <
  A,
  E extends DistilledErrorInput,
  C,
  CE extends DistilledErrorInput = never,
>(
  platform: SocialPlatform,
  credentials: Layer.Layer<C, CE>,
  httpClient: HttpClient.HttpClient,
  effect: Effect.Effect<A, E, C | HttpClient.HttpClient>,
): Effect.Effect<A, SocialAdapterError> =>
  effect.pipe(
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.provide(credentials),
    Effect.mapError((error) => classifyDistilledError(platform, error)),
  );

type InsightsFailure = "NoInsights" | "NotRead" | "TokenRejected";

/**
 * Meta answers HTTP 400 for a rejected token, a reached request limit and a post without insights
 * alike, so only its error code tells them apart.
 */
const classifyInsightsFailure = (error: DistilledErrorInput): InsightsFailure => {
  const maybeGraphError = Schema.decodeUnknownOption(GraphErrorSchema)(error);
  if (Option.isSome(maybeGraphError)) {
    const { code } = maybeGraphError.value.body.error;
    if (GRAPH_TOKEN_ERROR_CODES.has(code)) {
      return "TokenRejected";
    }

    return code === GRAPH_NO_INSIGHTS_ERROR_CODE ? "NoInsights" : "NotRead";
  }

  const tag = Option.getOrUndefined(
    Schema.decodeUnknownOption(StructuredDistilledErrorSchema)(error),
  )?._tag;

  return tag === "Unauthorized" ? "TokenRejected" : "NotRead";
};

export interface InsightRows<Row> {
  readonly failedMetricFields: readonly OrganicMetricField[];
  readonly rows: readonly Row[];
}

/**
 * Reads the numbers of posts that were already listed. A failure costs only `metricFields`, except
 * a rejected token, which fails the whole read.
 */
export const readInsightRows = <
  Row,
  E extends DistilledErrorInput,
  C,
  CE extends DistilledErrorInput = never,
>(input: {
  readonly credentials: Layer.Layer<C, CE>;
  readonly httpClient: HttpClient.HttpClient;
  readonly metricFields: readonly OrganicMetricField[];
  readonly platform: SocialPlatform;
  readonly request: Effect.Effect<readonly Row[], E, C | HttpClient.HttpClient>;
}): Effect.Effect<InsightRows<Row>, SocialAdapterError> =>
  input.request.pipe(
    Effect.provideService(HttpClient.HttpClient, input.httpClient),
    Effect.provide(input.credentials),
    Effect.matchEffect({
      onFailure: (error) => {
        const failure = classifyInsightsFailure(error);

        return failure === "TokenRejected"
          ? Effect.fail(classifyDistilledError(input.platform, error))
          : Effect.succeed({
              failedMetricFields: failure === "NotRead" ? input.metricFields : [],
              rows: [],
            });
      },
      onSuccess: (rows) => Effect.succeed({ failedMetricFields: [], rows }),
    }),
  );

/**
 * Shared runner for pre-publish `@distilled.cloud/*` calls (media upload init, container
 * creation, status polling) that have not committed a public post yet. Maps transient transport
 * and 5xx failures to `pre_publish_error` instead of ambiguous `network_error`.
 */
export const runPrePublishDistilled = <
  A,
  E extends DistilledErrorInput,
  C,
  CE extends DistilledErrorInput = never,
>(
  platform: SocialPlatform,
  credentials: Layer.Layer<C, CE>,
  httpClient: HttpClient.HttpClient,
  effect: Effect.Effect<A, E, C | HttpClient.HttpClient>,
): Effect.Effect<A, SocialAdapterError> =>
  runDistilled(platform, credentials, httpClient, effect).pipe(Effect.mapError(asPrePublishError));

export type PollStepResult<A> =
  | { readonly _tag: "done"; readonly value: A }
  | { readonly _tag: "pending"; readonly delayMs?: number };

export const defaultPollBackoffMs = (attempt: number): number => {
  if (attempt < 2) {
    return 250;
  }
  if (attempt < 6) {
    return 1000;
  }
  if (attempt < 12) {
    return 2000;
  }
  return 5000;
};

export const isTransientSocialAdapterError = (error: SocialAdapterError): boolean =>
  error.kind === "network_error" ||
  error.kind === "pre_publish_error" ||
  error.kind === "rate_limited";

/**
 * Polls an asynchronous media container/transcoding job with progressive backoff (~2+ min window
 * at the default 36 attempts). Propagates terminal auth/4xx/media errors immediately, retries only
 * transient errors, and fails with a safely retryable `pre_publish_error` if all attempts are
 * exhausted before readiness.
 */
export const pollUntilReady = <A>(input: {
  readonly label: string;
  readonly maxAttempts?: number;
  readonly platform: SocialPlatform;
  readonly poll: (attempt: number) => Effect.Effect<PollStepResult<A>, SocialAdapterError>;
}): Effect.Effect<A, SocialAdapterError> =>
  Effect.gen(function* () {
    const maxAttempts = input.maxAttempts ?? 36;
    let lastTransientError: SocialAdapterError | undefined;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const outcome = yield* input.poll(attempt).pipe(Effect.result);

      if (outcome._tag === "Success") {
        if (outcome.success._tag === "done") {
          return outcome.success.value;
        }

        if (attempt < maxAttempts - 1) {
          yield* Effect.sleep(
            Duration.millis(outcome.success.delayMs ?? defaultPollBackoffMs(attempt)),
          );
        }
        continue;
      }

      if (!isTransientSocialAdapterError(outcome.failure)) {
        return yield* outcome.failure;
      }

      lastTransientError = outcome.failure;
      if (attempt < maxAttempts - 1) {
        yield* Effect.sleep(Duration.millis(defaultPollBackoffMs(attempt)));
      }
    }

    return yield* new SocialAdapterError({
      kind: "pre_publish_error",
      platform: input.platform,
      reason:
        lastTransientError !== undefined
          ? `${input.label} did not finish after ${String(maxAttempts)} polling attempts (last error: ${lastTransientError.reason})`
          : `${input.label} did not reach ready state after ${String(maxAttempts)} polling attempts`,
    });
  });
