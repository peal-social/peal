import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Change } from "../Change/Change.ts";
import { TargetOptionsSchema } from "../Rules/TargetOptions.ts";
import { Schedule } from "../Schedule/Schedule.ts";

/**
 * Why a post did not go out on a social account. Stored in events: add a name,
 * never rename or remove one. These are the old server's 24, with their
 * stored spellings.
 */
export const FailureReason = Schema.Literals([
  // The platform refused the post as sent.
  "contentRejected",
  // The social account was disconnected before the post went out: nothing was sent.
  "socialAccountDisconnected",
  // The social account was turned off before the post went out: nothing was sent.
  "socialAccountDisabled",
  // A file was deleted, or is no longer ready: nothing was sent.
  "mediaRemoved",
  // The platform refused an image or a video.
  "mediaRejected",
  // The post was over an hour late (the servers were down at its time).
  "missed",
  // A member checked an unconfirmed post and found it missing.
  "notPublished",
  // The platform kept rate limiting until the attempt gave up.
  "rateLimited",
  // A daily allowance stayed spent until the attempt gave up.
  "quotaExceeded",
  // The social account's token expired or was revoked: reconnect it.
  "tokenExpired",
  // The platform could not be reached, and nothing was sent.
  "unavailable",
  // The platform takes only some posts from this server's app until it approves it.
  "appNotAudited",
  // The platform kept refusing this server's app for its billing.
  "appBillingLimit",
  // The workspace's plan had no room for it when it was due.
  "planLimit",
  // Some parts are live, and those after them cannot be sent from Peal.
  "partsNotSent",
  // The platform does not let this server's app post later parts as replies.
  "repliesNotAllowed",
  // A platform billed per post, and the customer has no payment method.
  "paymentMethodRequired",
  // The customer's monthly ceiling for that platform was reached.
  "xCeilingReached",
  // The customer's last payment failed.
  "paymentFailed",
  // The customer is on a plan from before per-social-account pricing.
  "perSocialAccountPricingRequired",
  // A thread was cut: its first parts are live, the meter refused the next.
  "xThreadCut",
  // The social account is a forum whose posts need a title the post has none of.
  "forumThreadNameRequired",
  // The chat moved to a new id, which the social account does not reach.
  "chatMigrated",
  // The app may not post in the chat's channel.
  "cannotPost",
]);
export type FailureReason = typeof FailureReason.Type;

/** Why the outcome of a call is not known. Stored: add, never rename. */
export const UnconfirmedReason = Schema.Literals([
  // The request may have reached the platform, and no answer came back.
  "noResponse",
  // An answer came back that could not be read.
  "unreadableResponse",
  // A run stopped during the call (the process restarted), and the platform
  // could not be asked whether the post went out.
  "interrupted",
  // The adapter failed during the call, after the request may have left.
  "adapterFailure",
  // The platform took the post and still had not said it was live.
  "stillProcessing",
  // The site refused the search for a post an earlier call may have made.
  "searchRefused",
  // The site holds several posts the call may have made.
  "severalOnSite",
]);
export type UnconfirmedReason = typeof UnconfirmedReason.Type;

/** The ways a platform refuses a call, nothing having gone live. */
export const RefusalKind = Schema.Literals([
  "PlatformUnavailable",
  "RateLimited",
  "TokenExpired",
  "MediaRejected",
  "BadRequest",
]);
export type RefusalKind = typeof RefusalKind.Type;

/**
 * The platform took the part, which is live. What it returned is a fact of
 * the platform's, not a decision of Peal's: recorded with the call.
 */
export const Live = Schema.TaggedStruct("Live", {
  platformPostId: Schema.String.check(Schema.isNonEmpty()),
  permalink: Schema.NullOr(Schema.String),
  // The platform made it private although Peal asked for more (YouTube).
  keptPrivate: Schema.Boolean,
  // It went live without the thumbnail its options named (YouTube).
  thumbnailNotSet: Schema.Boolean,
});
export type Live = typeof Live.Type;

/** Whether the part went live is not known: never sent again by Peal. */
export const Unknown = Schema.TaggedStruct("Unknown", { reason: UnconfirmedReason });
export type Unknown = typeof Unknown.Type;

/** The platform refused the call: nothing went live. `code` never holds content. */
export const Refused = Schema.TaggedStruct("Refused", {
  refusal: RefusalKind,
  code: Schema.NullOr(Schema.String),
  // How long the platform asked to wait, for a rate limit that said.
  retryAfterMillis: Schema.NullOr(Schema.Int),
});
export type Refused = typeof Refused.Type;

/** How one call to a platform ended. */
export const Outcome = Schema.Union([Live, Unknown, Refused]);
export type Outcome = typeof Outcome.Type;

/** What a target does after a call: try the part again after a wait, send the next part, or stop. */
export const After = Schema.Union([
  Schema.TaggedStruct("Retry", { delayMillis: Schema.Int }),
  Schema.TaggedStruct("Next", { part: Schema.Int, delaySeconds: Schema.Int }),
  Schema.TaggedStruct("Stop", {}),
]);
export type After = typeof After.Type;

/** A part that went live on the social account. A part found by hand may have no id. */
export const LivePart = Schema.Struct({
  index: Schema.Int,
  round: Schema.Int,
  platformPostId: Schema.NullOr(Schema.String),
  permalink: Schema.NullOr(Schema.String),
  publishedAt: Schema.DateTimeUtc,
});
export type LivePart = typeof LivePart.Type;

/**
 * One call to the platform, from the moment it was about to be made: its
 * round, part and attempt, when it started, and how it ended (null while
 * in flight). The round's calls only: a new round starts with none.
 */
export const Call = Schema.Struct({
  round: Schema.Int,
  part: Schema.Int,
  attempt: Schema.Int,
  startedAt: Schema.DateTimeUtc,
  // Whether its request took the social account's turn and left (`CallDispatched`):
  // a call never dispatched sent nothing, whatever stopped it.
  dispatched: Schema.Boolean,
  outcome: Schema.NullOr(Outcome),
  // What the target did next, decided when the call ended.
  after: Schema.NullOr(After),
});
export type Call = typeof Call.Type;

/** Where a post stands on one social account. */
export const Status = Schema.Union([
  // Waiting for the post's time.
  Schema.TaggedStruct("Pending", {}),
  // Sending. A cancel asked meanwhile lets the call in flight end and
  // starts no other.
  Schema.TaggedStruct("Publishing", {
    startedAt: Schema.DateTimeUtc,
    cancelRequested: Schema.Boolean,
  }),
  Schema.TaggedStruct("Published", {
    publishedAt: Schema.DateTimeUtc,
    // Null when a member confirmed it by hand without one.
    platformPostId: Schema.NullOr(Schema.String),
    permalink: Schema.NullOr(Schema.String),
    keptPrivate: Schema.Boolean,
    thumbnailNotSet: Schema.Boolean,
    // A member gave up the parts after the first that did not go out.
    partsLeftOut: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.TaggedStruct("Failed", {
    failedAt: Schema.DateTimeUtc,
    reason: FailureReason,
    code: Schema.NullOr(Schema.String),
  }),
  // It may be live: a member checks the platform, then confirms or retries.
  Schema.TaggedStruct("Unconfirmed", {
    attemptedAt: Schema.DateTimeUtc,
    reason: UnconfirmedReason,
  }),
  // `dropped`: a member took the social account off the post before it went out.
  Schema.TaggedStruct("Cancelled", {
    cancelledAt: Schema.DateTimeUtc,
    dropped: Schema.optionalKey(Schema.Boolean),
  }),
]);
export type Status = typeof Status.Type;

/**
 * A post on one connected account: its round (each retry is a new one),
 * the parts live there, the round's calls, and when the part to send next
 * is due.
 */
export const Target = Schema.Struct({
  targetId: PostTargetId,
  socialAccountId: SocialAccountId,
  // What only the social account's platform knows: a video's title, a board.
  options: Schema.optionalKey(TargetOptionsSchema),
  // Optional per-target schedule override when this social account fires at a different time than the post.
  schedule: Schema.optionalKey(Schedule),
  round: Schema.Int,
  liveParts: Schema.Array(LivePart),
  calls: Schema.Array(Call),
  dueAt: Schema.NullOr(Schema.DateTimeUtc),
  status: Status,
  // Once live: the last change asked of it on its platform, how many were
  // asked, and when it was deleted or last edited there.
  change: Schema.optionalKey(Change),
  changes: Schema.optionalKey(Schema.Int),
  removedAt: Schema.optionalKey(Schema.DateTimeUtc),
  editedAt: Schema.optionalKey(Schema.DateTimeUtc),
  pinned: Schema.optionalKey(Schema.Boolean),
  commentsEnabled: Schema.optionalKey(Schema.Boolean),
});
export type Target = typeof Target.Type;

/**
 * Which social account a post goes to, the id of its target there, and the options
 * it has there: what only the social account's platform knows (a video's title, a
 * board), checked by the platform's rules when the post gets its time.
 */
export const Destination = Schema.Struct({
  targetId: PostTargetId,
  socialAccountId: SocialAccountId,
  options: Schema.optionalKey(TargetOptionsSchema),
  schedule: Schema.optionalKey(Schedule),
});
export type Destination = typeof Destination.Type;

/** The effective schedule for one target: its own override when given, else the post's schedule. */
export const targetScheduleOf = (
  target: Pick<Destination, "schedule">,
  postSchedule: Schedule,
): Schedule => target.schedule ?? postSchedule;

/** Whether any target fires at a different instant than the post-level schedule. */
export const hasStaggeredTargets = (
  targets: ReadonlyArray<Pick<Destination, "schedule">>,
  postSchedule: Schedule,
): boolean =>
  targets.some(
    (target) =>
      target.schedule !== undefined && !DateTime.Equivalence(target.schedule.at, postSchedule.at),
  );

/** How a target's round ended, as recorded when it settles. */
export const Settlement = Schema.Union([
  Schema.TaggedStruct("Published", {
    platformPostId: Schema.NullOr(Schema.String),
    permalink: Schema.NullOr(Schema.String),
    keptPrivate: Schema.Boolean,
    thumbnailNotSet: Schema.Boolean,
    publishedAt: Schema.DateTimeUtc,
    partsLeftOut: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.TaggedStruct("Failed", { reason: FailureReason, code: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("Unconfirmed", {
    reason: UnconfirmedReason,
    attemptedAt: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Cancelled", {}),
]);
export type Settlement = typeof Settlement.Type;

/** How a post ended across its social accounts. */
export const Result = Schema.Literals([
  "published",
  "partiallyPublished",
  "unconfirmed",
  "failed",
  "cancelled",
]);
export type Result = typeof Result.Type;

/** Whether a member took the social account off the post before it went out. */
export const isDropped = (target: Target): boolean =>
  target.status._tag === "Cancelled" && target.status.dropped === true;

/** Whether a target's round is over, one way or another. */
export const isSettled = (target: Target): boolean =>
  target.status._tag !== "Pending" && target.status._tag !== "Publishing";

/** The call of this round, part and attempt, if one was started. */
export const callOf = (
  target: Target,
  round: number,
  part: number,
  attempt: number,
): Call | undefined =>
  target.calls.find(
    (call) => call.round === round && call.part === part && call.attempt === attempt,
  );

/** Whether a call to the platform was started and has not ended. */
export const hasCallInFlight = (target: Target): boolean =>
  target.calls.some((call) => call.outcome === null);

/**
 * How a post ended, from its settled targets: unconfirmed as soon as one
 * may be live (a member has to check), published when every social account has
 * it whole, partially when some do or some parts are live somewhere,
 * cancelled when every target was, failed otherwise.
 */
export const resultOf = (all: ReadonlyArray<Target>): Result => {
  // A social account taken off the post before it went out counts for nothing.
  const kept = all.filter((target) => !isDropped(target));
  const targets = kept.length === 0 ? all : kept;
  const statuses = targets.map((target) => target.status._tag);
  if (statuses.includes("Unconfirmed")) return "unconfirmed";
  const published = statuses.filter((status) => status === "Published").length;
  if (published > 0) return published === statuses.length ? "published" : "partiallyPublished";
  if (targets.some((target) => target.liveParts.length > 0)) return "partiallyPublished";
  return statuses.every((status) => status === "Cancelled") ? "cancelled" : "failed";
};

/**
 * Whether a member may send the target again, in a new round: one that
 * failed or is unconfirmed, unless every round would stop where this one
 * did (the part to reply to has no id, or the platform refuses replies).
 */
export const isRetryable = (target: Target): boolean => {
  const { status } = target;
  if (status._tag === "Unconfirmed") return true;
  if (status._tag !== "Failed") return false;
  if (status.reason === "partsNotSent" || status.reason === "repliesNotAllowed") return false;
  const last = target.liveParts.at(-1);
  return last === undefined || last.platformPostId !== null;
};
