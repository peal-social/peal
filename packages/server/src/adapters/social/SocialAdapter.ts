import type { SocialPlatform } from "@peal/shared/Platforms";
import type { TargetOptions } from "@peal/shared/TargetOptions";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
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
  readonly clicks: number;
  readonly comments: number;
  readonly externalPostId: string;
  readonly impressions: number;
  readonly likes: number;
  readonly permalink: string;
  readonly platform: SocialPlatform;
  readonly publishedAtIso: string;
  readonly shares: number;
  readonly source: "native" | "peal";
}

export interface SocialPlatformAdapter {
  readonly fetchNativePosts: (
    credentials: SocialCredentials,
    limit?: number,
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

const STATUS_401_RE = /\b401\b/u;
const STATUS_429_RE = /\b429\b/u;
const STATUS_400_OR_422_RE = /\b(?:400|422)\b/u;

export const classifyDistilledError = (
  platform: SocialPlatform,
  message: string,
): SocialAdapterError => {
  const lower = message.toLowerCase();

  let kind: SocialAdapterErrorKind = "network_error";
  if (
    STATUS_401_RE.test(lower) ||
    lower.includes("unauthorized") ||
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
    kind = "auth_expired";
  } else if (
    STATUS_429_RE.test(lower) ||
    lower.includes("rate limit") ||
    lower.includes("too many requests")
  ) {
    kind = "rate_limited";
  } else if (STATUS_400_OR_422_RE.test(lower) || lower.includes("invalid")) {
    kind = "content_rejected";
  }

  return new SocialAdapterError({
    kind,
    platform,
    reason: message,
  });
};
