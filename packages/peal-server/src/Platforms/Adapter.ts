import type * as DateTime from "effect/DateTime";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import type { Delivered } from "peal-domain-media/Asset/Delivery.query";
import type { LiveMetadata } from "peal-domain-publishing/Change/Change";
import type { Poll } from "peal-domain-publishing/Post/Content";
import type { TargetOptions } from "peal-domain-publishing/Rules/TargetOptions";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Login, Platform, SitePlatform } from "peal-domain-social-accounts/Platform";
import type { TokenLifetime } from "peal-domain-social-accounts/Token/TokenLifetime";
import type { Secret } from "../SocialAccounts/TokenVault.ts";
import type { ContentRefused } from "./Refusal/ContentRefused.ts";
import type { MediaRefused } from "./Refusal/MediaRefused.ts";
import type { RateLimited } from "./Refusal/RateLimited.ts";
import type { SignInRefused } from "./Refusal/SignInRefused.ts";
import type { TokenRefused } from "./Refusal/TokenRefused.ts";
import type { Unavailable } from "./Refusal/Unavailable.ts";

// The contract every platform implements. A platform implements the
// capabilities it has and leaves the others out: a platform that cannot
// delete has no `remove`, so a caller finds out by type, never from a
// method that throws. Every error is one of the refusals in `Refusal/`,
// decided on the platform's status and error names, never its words.

/** A call's token set and the account it reaches: what the gate hands an adapter. */
export interface Grant {
  readonly socialAccountId: SocialAccountId;
  readonly secret: Secret;
  /** Resolved BYO OAuth app credentials when the token set belongs to `secret.oauthAppId`. */
  readonly client?: OAuthClientOverride | null;
}

/** How a platform refuses a call that changes something, nothing having changed. */
export type CallRefusal = Unavailable | RateLimited | TokenRefused | ContentRefused | MediaRefused;

/** How a platform refuses a read. */
export type ReadRefusal = Unavailable | RateLimited | TokenRefused;

/** The platform took the call: what it made is live, under its id and address. */
export interface Live {
  readonly _tag: "Live";
  readonly platformPostId: string;
  readonly permalink: string | null;
  /** The platform made it private although asked for more (YouTube, for an unverified project). */
  readonly keptPrivate?: boolean;
  /** It went out without the thumbnail its options named (YouTube refused it, or the day's are spent). */
  readonly thumbnailNotSet?: boolean;
}

/**
 * Whether the call went through is not known: it may have reached the
 * platform and no answer came back (`noResponse`), the answer could not be
 * read (`unreadableResponse`), or the platform took it and has not said it
 * is live yet (`stillProcessing`). Never sent again by Peal.
 */
export interface Unknown {
  readonly _tag: "Unknown";
  readonly reason: "noResponse" | "unreadableResponse" | "stillProcessing";
}

export type Outcome = Live | Unknown;

// --- Connecting ------------------------------------------------------------

/** One account a sign-in reached, with its own token set. */
export interface Reached {
  /** The platform's id of the account: what makes it one of a kind in a workspace. */
  readonly platformAccountId: string;
  readonly handle: string;
  readonly displayName: string | null;
  readonly avatarUrl: string | null;
  readonly secret: Secret;
  readonly lifetime: TokenLifetime;
  readonly scopes: ReadonlyArray<string>;
}

/** Optional BYO OAuth app credentials overriding the server's default platform client. */
export interface OAuthClientOverride {
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
}

/**
 * A sign-in that sends the member to the platform's page and back to
 * `redirectUri` (`<PUBLIC_URL>/connect/<platform>/callback`, the address
 * registered at the platform): `start` says where to send them, and what
 * to keep server side until they come back (`kept`: a PKCE verifier, the
 * instance's app), which the connect flow seals under the state's digest;
 * `complete` exchanges the code the platform called back with.
 */
export interface RedirectSignIn {
  readonly _tag: "Redirect";
  readonly start: (request: {
    readonly state: string;
    readonly redirectUri: string;
    /** The server the member named (a Mastodon instance), for platforms with many; null otherwise. */
    readonly server: string | null;
    /** The way in the member chose, one of `capabilities.logins` (Instagram's three, LinkedIn's profile or page); null or absent where the platform has one. */
    readonly login?: Login | null;
    /** Optional custom OAuth scopes requested programmatically; null or absent uses the adapter's defaults. */
    readonly scopes?: ReadonlyArray<string> | null;
    /** Optional workspace BYO OAuth app credentials; null or absent uses the server's configured client. */
    readonly client?: OAuthClientOverride | null;
  }) => Effect.Effect<
    { readonly url: string; readonly kept: string; readonly server: string | null },
    SignInRefused | Unavailable
  >;
  readonly complete: (request: {
    readonly code: string;
    readonly redirectUri: string;
    readonly kept: string;
    readonly server: string | null;
    /** The way in the sign-in was started with, as `start` was given it. */
    readonly login?: Login | null;
    /**
     * The `iss` the platform sent the browser back with (RFC 9207), null when
     * none came: a platform whose servers name themselves (Bluesky's) refuses
     * a code another server sent back, before exchanging it.
     */
    readonly issuer?: string | null;
    /** Optional workspace BYO OAuth app credentials used when `start` ran. */
    readonly client?: OAuthClientOverride | null;
  }) => Effect.Effect<ReadonlyArray<Reached>, SignInRefused | Unavailable>;
}

/**
 * A sign-in with a secret the member gives Peal, no page to leave for: an
 * app password and the account's handle, a chat's webhook.
 */
export interface SecretSignIn {
  readonly _tag: "Secret";
  readonly connect: (request: {
    /** What names the account beside the secret (a handle, a chat, a user); empty where the secret alone names it. */
    readonly identifier: string;
    readonly secret: string;
    /** The server the member named (a self-hosted site's address), for platforms with many; null or left out otherwise. */
    readonly server?: string | null;
  }) => Effect.Effect<Reached, SignInRefused | Unavailable>;
}

export type SignIn = RedirectSignIn | SecretSignIn;

/** A renewed token set, as the platform answered. */
export interface Renewed {
  readonly secret: Secret;
  readonly lifetime: TokenLifetime;
  readonly scopes: ReadonlyArray<string>;
}

// --- Publishing ------------------------------------------------------------

/** A ready file, as the media model delivers it (`MediaFiles.deliver`). */
export type File = Delivered;

/** A file a part shows, by its id: the adapter asks `MediaFiles` for it when it sends. */
export interface Attached {
  readonly assetId: MediaAssetId;
  /** What the post says the file shows, else the file's own description; empty when neither says. */
  readonly altText: string;
}

/** One part of a post as it goes out on one account: its text, files and what it answers. */
export interface PublishCall {
  readonly grant: Grant;
  readonly workspaceId: WorkspaceId;
  readonly text: string;
  readonly media: ReadonlyArray<Attached>;
  /** Earlier parts' ids, for a part after the first: the one it answers, and the thread's first. */
  readonly replyTo: { readonly parent: string; readonly root: string } | null;
  /** The post's poll, on its first part only. */
  readonly poll: Poll | null;
  /** What only this platform knows (a visibility, a language, who may reply). */
  readonly options: TargetOptions | null;
  /** Shared by every run of the call: what the adapter derives anything it sends from. */
  readonly idempotencyKey: string;
  readonly startedAt: DateTime.Utc;
}

/** A change to one live part: delete it, or replace its text. */
export interface ChangeCall {
  readonly grant: Grant;
  readonly platformPostId: string;
  /** A call a run began and never saw end, made again. */
  readonly resumed: boolean;
}

/** The account's own comment under its post, or its repost of it. */
export interface ReplyCall {
  readonly grant: Grant;
  readonly platformPostId: string;
  readonly kind: "comment" | "repost";
  readonly text: string | null;
  readonly idempotencyKey: string;
  readonly startedAt: DateTime.Utc;
}

// --- Reading ---------------------------------------------------------------

/** A post's counts as the platform shows them now; null where it does not say. */
export interface PostCounts {
  readonly likes: number;
  readonly comments: number;
  readonly shares: number;
  readonly quotes: number | null;
  readonly impressions: number | null;
}

/** What reading one post found. */
export type PostRead =
  | { readonly _tag: "Counted"; readonly counts: PostCounts }
  | { readonly _tag: "Missing" };

/** An account's counters now; null where the platform hides one. */
export interface AccountCounts {
  readonly followers: number | null;
  readonly following: number | null;
  readonly posts: number | null;
}

/** One recent post returned by a platform's feed/timeline endpoint for external-post syncing. */
export interface RecentPost {
  readonly platformPostId: string;
  readonly permalink: string | null;
  readonly publishedAt: DateTime.Utc;
  readonly counts: PostCounts | null;
}

/** One comment under a post, as the platform gives it: facts for the inbox's store, never an event. */
export interface PlatformComment {
  readonly platformCommentId: string;
  /** The comment it answers, when it answers one rather than the post. */
  readonly inReplyTo: string | null;
  readonly text: string;
  readonly authorId: string;
  readonly authorHandle: string;
  readonly authorName: string | null;
  readonly permalink: string | null;
  readonly createdAt: DateTime.Utc;
  /** Written by the connected account itself. */
  readonly fromAccount: boolean;
}

/**
 * What reading a post's comments found. `complete` says the read reached
 * every comment the platform shows: only a complete read may let the inbox
 * forget a comment it did not see.
 */
export interface CommentsRead {
  readonly comments: ReadonlyArray<PlatformComment>;
  readonly complete: boolean;
}

/** One post published directly on a platform (by Peal or outside Peal). */
export interface ExternalPost {
  readonly platformPostId: string;
  readonly permalink: string | null;
  readonly text: string;
  readonly publishedAt: DateTime.Utc | null;
  readonly mediaType: "text" | "image" | "video" | "carousel" | "unknown";
  readonly likes: number | null;
  readonly comments: number | null;
  readonly shares: number | null;
}

/** One page of recent posts read from a connected platform account. */
export interface ExternalPostsPage {
  readonly items: ReadonlyArray<ExternalPost>;
  readonly nextCursor: string | null;
}

// --- The adapter -----------------------------------------------------------

/**
 * What the per-platform rules and the connect forms need to know of a
 * platform, besides the publishing model's own text and media rules.
 */
export interface Capabilities {
  /** Whether a sign-in names a server (a Mastodon instance). */
  readonly server: boolean;
  /** Whether a part after the first can be sent as a reply (a thread). */
  readonly threads: boolean;
  /** The most files one part takes. */
  readonly maxMedia: number;
  /** Whether a call that may have gone through can be looked up (`resume`) rather than left unknown. */
  readonly lookUp: boolean;
  /**
   * The ways in a member chooses between, in the order offered, where the
   * platform has several (Instagram's `instagramLogin`, `facebookLogin`,
   * `unifiedLogin`; LinkedIn's `linkedinProfile`, `linkedinPage`): only
   * those this server is configured for. Absent where there is one way in;
   * a sign-in started without one takes the first.
   */
  readonly logins?: ReadonlyArray<Login>;
}

/**
 * One platform, as the server speaks to it. Every call but the sign-in
 * runs inside the account's gate, with the token in force. Required: what
 * every social platform does (sign in, publish, find out what a call did).
 * The rest is there where the platform has it.
 */
export interface PlatformAdapter {
  readonly platform: Platform;
  readonly capabilities: Capabilities;
  readonly signIn: SignIn;
  /** Absent where a token lasts until revoked (Mastodon's). */
  readonly renew?: (grant: Grant) => Effect.Effect<Renewed, TokenRefused | Unavailable>;
  /** Best effort, bounded in time: takes the grant back at the platform where it allows it. */
  readonly revoke?: (grant: Grant) => Effect.Effect<void, Unavailable>;
  readonly publish: (call: PublishCall) => Effect.Effect<Outcome, CallRefusal>;
  /**
   * What became of a call never seen to end. Never sends blindly: it looks
   * the post up by what the call was sent under, sends again only where the
   * platform keeps the call's key, and answers `Unknown` otherwise.
   */
  readonly resume: (call: PublishCall) => Effect.Effect<Outcome, CallRefusal>;
  /** Deletes a live part; one the platform no longer has is `alreadyGone`. */
  readonly remove?: (
    call: ChangeCall,
  ) => Effect.Effect<{ readonly alreadyGone: boolean }, CallRefusal>;
  /** Replaces a live part's text. */
  readonly edit?: (
    call: ChangeCall & { readonly text: string },
  ) => Effect.Effect<void, CallRefusal>;
  /** Pins a live post on its platform. */
  readonly pin?: (call: ChangeCall) => Effect.Effect<void, CallRefusal>;
  /** Unpins a live post on its platform. */
  readonly unpin?: (call: ChangeCall) => Effect.Effect<void, CallRefusal>;
  /** Enables or disables comments on a live post. */
  readonly setCommentsEnabled?: (
    call: ChangeCall & { readonly enabled: boolean },
  ) => Effect.Effect<void, CallRefusal>;
  /** Updates live metadata on a published post (e.g., YouTube title/description/tags/visibility/playlist, Pinterest pin fields). */
  readonly updateMetadata?: (
    call: ChangeCall & { readonly metadata: LiveMetadata },
  ) => Effect.Effect<void, CallRefusal>;
  /** The account's own comment under its post, or its repost. */
  readonly reply?: (call: ReplyCall) => Effect.Effect<Outcome, CallRefusal>;
  /** What became of a reply never seen to end: never sends blindly. */
  readonly findReply?: (call: ReplyCall) => Effect.Effect<Outcome, CallRefusal>;
  readonly postCounts?: (
    grant: Grant,
    platformPostId: string,
  ) => Effect.Effect<PostRead, ReadRefusal>;
  readonly accountCounts?: (grant: Grant) => Effect.Effect<AccountCounts, ReadRefusal>;
  readonly recentPosts?: (
    grant: Grant,
    limit: number,
  ) => Effect.Effect<ReadonlyArray<RecentPost>, ReadRefusal>;
  readonly comments?: (
    grant: Grant,
    platformPostId: string,
  ) => Effect.Effect<CommentsRead, ReadRefusal>;
  /** Lists recent posts published on the connected account directly from the platform. */
  readonly listPosts?: (
    grant: Grant,
    query: { readonly limit: number; readonly cursor: string | null },
  ) => Effect.Effect<ExternalPostsPage, ReadRefusal>;
}

/** What a website's account adapter leaves out: everything about posts. */
type PostCalls = Exclude<
  keyof PlatformAdapter,
  "platform" | "capabilities" | "signIn" | "renew" | "revoke"
>;

/**
 * A website's account (WordPress, WordPress.com, DEV, Hashnode): Peal
 * signs in to it and keeps its token here, and the gate renews it here,
 * but its calls are the blogs model's (`Blogs/SiteAdapters.ts`): it makes
 * no post, so it has no `publish`, and publishing refuses it before any
 * call (`noAdapter`).
 */
export type SiteAccountAdapter = Pick<
  PlatformAdapter,
  "capabilities" | "signIn" | "renew" | "revoke"
> & {
  readonly platform: SitePlatform;
} & { readonly [K in PostCalls]?: undefined };

/** Any adapter of the registry: a social platform's, or a website's account. */
export type AnyAdapter = PlatformAdapter | SiteAccountAdapter;

/** Whether the adapter makes posts (a social platform's), not a website's account. */
export const makesPosts = (adapter: AnyAdapter): adapter is PlatformAdapter =>
  adapter.publish !== undefined;
