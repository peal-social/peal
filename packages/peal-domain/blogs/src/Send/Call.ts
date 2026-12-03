import * as Schema from "effect/Schema";

// The words of the publishing model's `Post/Target.ts`, for the same
// concepts: a call, its outcome, what follows it, how a round settles.
// Articles keep their own lists of reasons, a subset of the posts'.

/**
 * Why an article did not go out. Stored in events: add a name, never
 * rename or remove one. The old server's ten, with their stored spellings,
 * each also one of the posts' reasons.
 */
export const FailureReason = Schema.Literals([
  // The site refused the article as sent.
  "contentRejected",
  // The website was disconnected before the article went out: nothing was sent.
  "socialAccountDisconnected",
  // The website was turned off before the article went out: nothing was sent.
  "socialAccountDisabled",
  // A file it shows was deleted, or is no longer ready: nothing was sent.
  "mediaRemoved",
  // The site refused one of its images.
  "mediaRejected",
  // The article was over an hour late (the servers were down at its time).
  "missed",
  // The site kept rate limiting until the attempt gave up.
  "rateLimited",
  // The site refused the social account's credential: reconnect the website.
  "tokenExpired",
  // The site could not be reached, and nothing was sent.
  "unavailable",
  // The workspace held more social accounts or members than its plan when it was due.
  "planLimit",
]);
export type FailureReason = typeof FailureReason.Type;

/** Why it is not known whether a call made the site's post. Stored: add, never rename. */
export const UnconfirmedReason = Schema.Literals([
  // The request may have reached the site, and no answer came back.
  "noResponse",
  // An answer came back that could not be read.
  "unreadableResponse",
  // A run stopped during the call, and the site could not be searched for the post.
  "interrupted",
  // The adapter failed during the call, after the request may have left.
  "adapterFailure",
  // The site refused the search for a post an earlier call may have made.
  "searchRefused",
  // The site holds several posts the call may have made, or one another article holds.
  "severalOnSite",
]);
export type UnconfirmedReason = typeof UnconfirmedReason.Type;

/** The ways a site refuses a call, nothing having been made. */
export const RefusalKind = Schema.Literals([
  "PlatformUnavailable",
  "RateLimited",
  "TokenExpired",
  "MediaRejected",
  "BadRequest",
]);
export type RefusalKind = typeof RefusalKind.Type;

/**
 * The site has the article's post: made by this call, or found by a search
 * (`found`). What the site returned is a fact of the site's, recorded with
 * the call.
 */
export const Live = Schema.TaggedStruct("Live", {
  platformPostId: Schema.String.check(Schema.isNonEmpty()),
  permalink: Schema.NullOr(Schema.String),
  found: Schema.Boolean,
});
export type Live = typeof Live.Type;

/** A search found no post the earlier call may have made: the article is sent. Only a `find` answers it. */
export const Absent = Schema.TaggedStruct("Absent", {});
export type Absent = typeof Absent.Type;

/** Whether the site has the post is not known: never sent again by Peal. */
export const Unknown = Schema.TaggedStruct("Unknown", { reason: UnconfirmedReason });
export type Unknown = typeof Unknown.Type;

/** The site refused the call: nothing was made. `code` never holds content. */
export const Refused = Schema.TaggedStruct("Refused", {
  refusal: RefusalKind,
  code: Schema.NullOr(Schema.String),
  retryAfterMillis: Schema.NullOr(Schema.Int),
});
export type Refused = typeof Refused.Type;

/** How one call to the site ended. */
export const Outcome = Schema.Union([Live, Absent, Unknown, Refused]);
export type Outcome = typeof Outcome.Type;

/**
 * What a call is: `publish` makes the site's post; `find` looks for the
 * post an earlier round's call may have made, since `since`, and makes
 * nothing.
 */
export const Kind = Schema.Literals(["publish", "find"]);
export type Kind = typeof Kind.Type;

/** What the round does after a call: the next call at once, the same after a wait, or stop. */
export const After = Schema.Union([
  Schema.TaggedStruct("Next", {}),
  Schema.TaggedStruct("Retry", { delayMillis: Schema.Int }),
  Schema.TaggedStruct("Stop", {}),
]);
export type After = typeof After.Type;

/**
 * One call to the site, from the moment it was about to be made: its round
 * and attempt, what it is, when it started, since when a `find` looks, and
 * how it ended (null while in flight). The round's calls only.
 */
export const Call = Schema.Struct({
  round: Schema.Int,
  attempt: Schema.Int,
  kind: Kind,
  startedAt: Schema.DateTimeUtc,
  since: Schema.DateTimeUtc,
  outcome: Schema.NullOr(Outcome),
  after: Schema.NullOr(After),
});
export type Call = typeof Call.Type;

/** How a round ended, as recorded when the article settles. */
export const Settlement = Schema.Union([
  Schema.TaggedStruct("Published", {
    platformPostId: Schema.String,
    permalink: Schema.NullOr(Schema.String),
    publishedAt: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Failed", { reason: FailureReason, code: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("Unconfirmed", {
    reason: UnconfirmedReason,
    attemptedAt: Schema.DateTimeUtc,
  }),
]);
export type Settlement = typeof Settlement.Type;

/** The key a call is made under, the same for every run of it. */
export const idempotencyKeyOf = (articleId: string, round: number, attempt: number): string =>
  `${articleId}/${round}/${attempt}`;
