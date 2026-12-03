import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { PostMetrics, SocialAccountMetrics } from "peal-domain-analytics/Metrics";
import type { Platform } from "peal-domain-analytics/Platform";
import type { PostFound, PutOff, Unreadable } from "peal-domain-analytics/Reader.external";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { TokenRefused } from "../Platforms/Refusal/TokenRefused.ts";
import type { Secret } from "../SocialAccounts/TokenVault.ts";

/** What the gate hands a metrics read: whose account, its token in force and what that token allows. */
export interface ReadCall {
  readonly socialAccountId: SocialAccountId;
  readonly secret: Secret;
  readonly scopes: ReadonlyArray<string>;
}

/** A recent post discovered on a platform for external-post syncing. */
export interface ExternalPlatformPost {
  readonly platformPostId: string;
  readonly permalink: string | null;
  readonly publishedAt: DateTime.Utc;
  /** Inline metrics returned by the platform's list endpoint, if any. */
  readonly metrics: PostMetrics | null;
}

/**
 * One platform's metrics, read inside the social account's gate: a post's
 * metrics now, an account's counters and platform-dated days, and optionally
 * recent posts published on the account for external post syncing.
 */
export interface MetricsAdapter {
  readonly post: (
    call: ReadCall & { readonly platformPostId: string },
  ) => Effect.Effect<PostFound, PutOff | Unreadable | TokenRefused>;
  readonly socialAccount: (
    call: ReadCall,
  ) => Effect.Effect<SocialAccountMetrics, PutOff | Unreadable | TokenRefused>;
  readonly listPosts?: (
    call: ReadCall & { readonly limit: number },
  ) => Effect.Effect<ReadonlyArray<ExternalPlatformPost>, PutOff | Unreadable | TokenRefused>;
}

/** The metrics readers the server has, by platform: a platform without one is read as `unsupported`. */
export class MetricsAdapters extends Context.Service<
  MetricsAdapters,
  { readonly of: (platform: Platform) => MetricsAdapter | undefined }
>()("Peal/Analytics/MetricsAdapters") {}

/** The registry with these readers. */
export const metricsAdaptersOf = (adapters: Partial<Record<Platform, MetricsAdapter>>) =>
  Layer.succeed(MetricsAdapters, { of: (platform) => adapters[platform] });

/** No reader at all: what a server runs until the platforms' reads are ported. */
export const NoMetrics = metricsAdaptersOf({});
