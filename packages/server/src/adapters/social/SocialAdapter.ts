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
  readonly credentials: SocialCredentials;
  readonly firstComment?: string;
  readonly linkCard?: SocialLinkCard;
  readonly media: readonly SocialMediaAttachment[];
  readonly targetOptions: TargetOptions;
  readonly text: string;
  /** Additional thread segments (X threads, Bluesky/Threads chains). */
  readonly threadParts?: readonly string[];
  /** Explicit guardrail acknowledgment for X posts containing external links ($0.20 surcharge). */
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

export const classifyDistilledError = (
  platform: SocialPlatform,
  message: string,
): SocialAdapterError => {
  const lower = message.toLowerCase();

  let kind: SocialAdapterErrorKind = "network_error";
  if (lower.includes("401") || lower.includes("unauthorized") || lower.includes("token")) {
    kind = "auth_expired";
  } else if (lower.includes("429") || lower.includes("rate limit")) {
    kind = "rate_limited";
  } else if (lower.includes("400") || lower.includes("422") || lower.includes("invalid")) {
    kind = "content_rejected";
  }

  return new SocialAdapterError({
    kind,
    platform,
    reason: message,
  });
};
