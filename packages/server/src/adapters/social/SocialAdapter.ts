import type { SocialPlatform } from "@peal/shared/Platforms";
import type { TargetOptions } from "@peal/shared/TargetOptions";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

export const SocialAdapterErrorKind = Schema.Literals([
  "auth_expired",
  "rate_limited",
  "content_rejected",
  "media_rejected",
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

export interface LiveVerificationResult {
  readonly externalPostId: string;
  readonly permalink?: string;
  readonly platform: SocialPlatform;
  readonly publiclyVisible: boolean;
  readonly reason?: string;
  readonly verified: boolean;
}

export interface NativePostMetricRow {
  readonly avgWatchTimeMs?: number | null;
  readonly clicks: number | null;
  readonly comments: number | null;
  readonly completionRate?: number | null;
  readonly externalPostId: string;
  readonly impressions: number | null;
  readonly likes: number | null;
  readonly permalink: string;
  readonly platform: SocialPlatform;
  readonly publishedAtIso: string;
  readonly reach: number | null;
  readonly saves: number | null;
  readonly shares: number | null;
  readonly source: "native" | "peal";
  readonly views: number | null;
  readonly watchTimeMs?: number | null;
}

export interface FetchNativePostsOptions {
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
  ) => Effect.Effect<LiveVerificationResult, SocialAdapterError>;
}

export interface SocialAdapterRegistryShape {
  readonly all: readonly SocialPlatformAdapter[];
  readonly get: (platform: SocialPlatform) => SocialPlatformAdapter;
}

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
  readonly _tag?: string;
  readonly message?: string;
  readonly reason?: string;
  readonly status?: number;
  readonly statusCode?: number;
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
  message: Schema.optional(Schema.String),
  reason: Schema.optional(Schema.String),
  status: Schema.optional(Schema.Finite),
  statusCode: Schema.optional(Schema.Finite),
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
  ["ServiceUnavailable", "network_error"],
  ["TooManyRequests", "rate_limited"],
  ["Unauthorized", "auth_expired"],
  ["UnprocessableEntity", "content_rejected"],
]);

const classifyByTag = (tag: string): SocialAdapterErrorKind | null =>
  DISTILLED_TAG_KINDS.get(tag) ?? null;

const classifyByStatus = (status: number): SocialAdapterErrorKind | null => {
  if (status === 401 || status === 403) {
    return "auth_expired";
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
    lower.includes("rate limit") ||
    lower.includes("too many requests") ||
    lower.includes("toomanyrequests")
  ) {
    return "rate_limited";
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

const formatFallbackValue = (err: DistilledErrorInput): string => {
  try {
    const serialized = JSON.stringify(err);
    if (serialized !== undefined && serialized.length > 0 && serialized !== "{}") {
      return serialized;
    }
  } catch {
    // Circular or non-JSON-serializable value; fall back below.
  }

  return "Unknown upstream adapter error";
};

const formatDistilledReason = (
  err: DistilledErrorInput,
  structured: typeof StructuredDistilledErrorSchema.Type | undefined,
): string => {
  if (Schema.is(Schema.String)(err)) {
    return err;
  }

  if (structured !== undefined) {
    const tag = structured._tag;
    const detail = structured.message ?? structured.reason;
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

  if (err instanceof Error) {
    return err.message;
  }

  return formatFallbackValue(err);
};

export const classifyDistilledError = (
  platform: SocialPlatform,
  err: DistilledErrorInput,
): SocialAdapterError => {
  if (Schema.is(SocialAdapterError)(err)) {
    return err;
  }

  const structured = Option.getOrUndefined(
    Schema.decodeUnknownOption(StructuredDistilledErrorSchema)(err),
  );
  const reason = formatDistilledReason(err, structured);

  const tagKind = structured?._tag !== undefined ? classifyByTag(structured._tag) : null;
  if (tagKind !== null) {
    return new SocialAdapterError({ kind: tagKind, platform, reason });
  }

  const statusCode = structured?.status ?? structured?.statusCode;
  const statusKind = statusCode !== undefined ? classifyByStatus(statusCode) : null;
  if (statusKind !== null) {
    return new SocialAdapterError({ kind: statusKind, platform, reason });
  }

  return new SocialAdapterError({
    kind: classifyByMessage(reason),
    platform,
    reason,
  });
};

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
  creds: Layer.Layer<C, CE>,
  httpClient: HttpClient.HttpClient,
  effect: Effect.Effect<A, E, C | HttpClient.HttpClient>,
): Effect.Effect<A, SocialAdapterError> =>
  effect.pipe(
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.provide(creds),
    Effect.mapError((err) => classifyDistilledError(platform, err)),
  );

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
  return 2000;
};

export const isTransientSocialAdapterError = (err: SocialAdapterError): boolean =>
  err.kind === "network_error" || err.kind === "rate_limited";

/**
 * Polls an asynchronous media container/transcoding job with progressive backoff.
 * Propagates terminal auth/4xx/media errors immediately, retries only transient errors,
 * and fails with a retryable `network_error` if all attempts are exhausted before readiness.
 */
export const pollUntilReady = <A>(input: {
  readonly label: string;
  readonly maxAttempts?: number;
  readonly platform: SocialPlatform;
  readonly poll: (attempt: number) => Effect.Effect<PollStepResult<A>, SocialAdapterError>;
}): Effect.Effect<A, SocialAdapterError> =>
  Effect.gen(function* () {
    const maxAttempts = input.maxAttempts ?? 20;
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
      kind: "network_error",
      platform: input.platform,
      reason:
        lastTransientError !== undefined
          ? `${input.label} did not finish after ${String(maxAttempts)} polling attempts (last error: ${lastTransientError.reason})`
          : `${input.label} did not reach ready state after ${String(maxAttempts)} polling attempts`,
    });
  });
