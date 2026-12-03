import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { SocialAccountMetrics } from "peal-domain-analytics/Metrics";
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

/**
 * One platform's metrics, read inside the social account's gate: a post's
 * metrics now, and an account's counters and the days the platform dated
 * itself. Ids only. A platform that asks to slow down, does not answer, or
 * answers with a page from something on the way puts the read off; one
 * that refuses for a lack of scope, or an account it reads nothing on,
 * makes it unreadable. A refused token never marks the account here:
 * only the platform's own JSON error does, which the reader answers as
 * `TokenRefused`; the gate then renews the token, or marks the account.
 *
 * Until the shared platform contract gains these reads (the report names
 * them), analytics keeps this registry of its own, with a fake.
 */
export interface MetricsAdapter {
  readonly post: (
    call: ReadCall & { readonly platformPostId: string },
  ) => Effect.Effect<PostFound, PutOff | Unreadable | TokenRefused>;
  readonly socialAccount: (
    call: ReadCall,
  ) => Effect.Effect<SocialAccountMetrics, PutOff | Unreadable | TokenRefused>;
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
