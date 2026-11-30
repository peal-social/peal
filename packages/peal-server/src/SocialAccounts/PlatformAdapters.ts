import type { Platform } from "peal-domain-social-accounts/Platform";
import type { PlatformUnavailable as RenewalUnavailable, RenewalRefused } from "peal-domain-social-accounts/Tokens.external";
import type { TokenLifetime } from "peal-domain-social-accounts/Token/TokenLifetime";
import type { Part } from "peal-domain-publishing/Post/Content";
import type { Live, Unknown } from "peal-domain-publishing/Post/Target";
import type { BadRequest } from "peal-domain-publishing/Send/BadRequest.rejection";
import type { MediaRejected } from "peal-domain-publishing/Send/MediaRejected.rejection";
import type { PlatformUnavailable } from "peal-domain-publishing/Send/PlatformUnavailable.rejection";
import type { RateLimited } from "peal-domain-publishing/Send/RateLimited.rejection";
import type { TokenExpired } from "peal-domain-publishing/Send/TokenExpired.rejection";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Secret } from "./TokenVault.ts";

/** One call publishing a part: what the gate hands an adapter, the token included. */
export interface Call {
  readonly socialAccountId: SocialAccountId;
  readonly secret: Secret;
  readonly part: Part;
  readonly index: number;
  /** Shared by every run of the call: what the adapter derives anything it sends from. */
  readonly idempotencyKey: string;
  readonly startedAt: DateTime.Utc;
}

/** One call changing a live part: deleting it, or replacing its text with `text`. */
export interface ChangeCall {
  readonly socialAccountId: SocialAccountId;
  readonly secret: Secret;
  readonly platformPostId: string;
  /** The edit's text; null when deleting. */
  readonly text: string | null;
  /** A call a run began and never saw end, made again. */
  readonly resumed: boolean;
}

/** One follow-up: the social account's comment under its own post, or its repost of it. */
export interface ReplyCall {
  readonly socialAccountId: SocialAccountId;
  readonly secret: Secret;
  readonly platformPostId: string;
  readonly kind: "comment" | "repost";
  readonly text: string | null;
  readonly idempotencyKey: string;
  readonly startedAt: DateTime.Utc;
}

/** How a platform refuses a call, nothing having gone live. */
export type Refusal = PlatformUnavailable | RateLimited | TokenExpired | MediaRejected | BadRequest;

/**
 * One platform, as the server speaks to it, each call inside the social account's
 * gate: publish a part, find out what became of a call never seen to end
 * (never sending blindly), delete or edit a live part, comment under or
 * repost a live post, and renew a token.
 */
export interface PlatformAdapter {
  readonly publish: (call: Call) => Effect.Effect<Live | Unknown, Refusal>;
  readonly resume: (call: Call) => Effect.Effect<Live | Unknown, Refusal>;
  readonly remove: (call: ChangeCall) => Effect.Effect<{ readonly alreadyGone: boolean }, Refusal>;
  readonly edit: (call: ChangeCall) => Effect.Effect<void, Refusal>;
  readonly reply: (call: ReplyCall) => Effect.Effect<Live | Unknown, Refusal>;
  readonly replyResume: (call: ReplyCall) => Effect.Effect<Live | Unknown, Refusal>;
  readonly renew: (
    secret: Secret,
  ) => Effect.Effect<
    { readonly secret: Secret; readonly lifetime: TokenLifetime; readonly scopes: ReadonlyArray<string> },
    RenewalRefused | RenewalUnavailable
  >;
}

/**
 * The platform adapters the server has, by platform. None of the fifteen
 * real ones is ported yet: a platform without one is unavailable, and
 * nothing is sent. The fake platform stands in for one in tests and the
 * local entry.
 */
export class PlatformAdapters extends Context.Service<
  PlatformAdapters,
  { readonly of: (platform: Platform) => PlatformAdapter | undefined }
>()("Peal/SocialAccounts/PlatformAdapters") {}

/** The registry with these adapters. */
export const adaptersOf = (adapters: Partial<Record<Platform, PlatformAdapter>>) =>
  Layer.succeed(PlatformAdapters, { of: (platform) => adapters[platform] });

/** No adapter at all: what a server runs until the platforms are ported. */
export const NoPlatforms = adaptersOf({});
