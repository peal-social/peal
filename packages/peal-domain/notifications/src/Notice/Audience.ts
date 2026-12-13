import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import type { Kind, KindTag } from "./Kind.ts";

/**
 * Who a notice is for besides those its kind names, as the model that asks
 * for it knows them:
 *
 * - `author`: for a post's notice, the member who wrote it, whatever their
 *   role; for a video's, the member who asked for it.
 * - `followers`: members who follow the post besides its author, such as
 *   whoever asked for its approval.
 * - `except`: the member who did what the notice tells, who needs no
 *   telling.
 * - `everyoneWhoMayAct`: every member who may act hears too, as for a rule
 *   whose starter can no longer act.
 */
export const Audience = Schema.Struct({
  author: Schema.NullOr(UserId),
  followers: Schema.Array(UserId),
  except: Schema.NullOr(UserId),
  everyoneWhoMayAct: Schema.Boolean,
});
export type Audience = typeof Audience.Type;

/** An audience with nobody named: the kind alone says who hears. */
export const nobodyNamed: Audience = {
  author: null,
  followers: [],
  except: null,
  everyoneWhoMayAct: false,
};

// The permissions of other models, as their packages name them. A model
// renaming one renames it here.
const schedulePosts = "post:schedule";
const readPosts = "post:read";
const approvePosts = "post:approve";
const connectSocialAccounts = "social-accounts:connect";
const readInbox = "inbox:read";
const replyInInbox = "inbox:reply";
const uploadMedia = "media:upload";
const manageBilling = "billing:manage";
const manageWebhooks = "webhooks:manage";
const authorizeAds = "ads:authorize";
const manageAds = "ads:manage";

/** The permission a reader holds to act on what a notice tells; who hears follows from it. */
const actors: Record<KindTag, string> = {
  PostPublished: schedulePosts,
  PostFailed: schedulePosts,
  PostUnconfirmed: schedulePosts,
  PostApprovalRequested: approvePosts,
  PostApproved: schedulePosts,
  PostRejected: schedulePosts,
  PostCommented: schedulePosts,
  CommentsReceived: replyInInbox,
  MessagesReceived: replyInInbox,
  MessagesTurnedOff: connectSocialAccounts,
  SocialAccountReconnectRequired: connectSocialAccounts,
  SocialAccountReconnectSoon: connectSocialAccounts,
  SubscriptionStarted: manageBilling,
  TrialEnding: manageBilling,
  PaymentMethodNeeded: manageBilling,
  PlansRetiring: manageBilling,
  AllowanceReached: manageBilling,
  SpendCapUsed: manageBilling,
  SubscriptionRenewing: manageBilling,
  SubscriptionCancelled: manageBilling,
  SubscriptionWithdrawn: manageBilling,
  WebhookEndpointDisabled: manageWebhooks,
  WebhookDeliveriesFailing: manageWebhooks,
  RecyclingEnded: schedulePosts,
  FeedStopped: schedulePosts,
  FollowUpsNotSent: schedulePosts,
  FollowUpRuleStopped: schedulePosts,
  CommentRuleStopped: replyInInbox,
  VideoGenerationEnded: uploadMedia,
  SlideshowEnded: uploadMedia,
  AdConnectionReconnectRequired: manageAds,
  // What a boost spends answers to the owners, who allowed it.
  AdBoostChanged: authorizeAds,
};

const aboutPosts: ReadonlyArray<KindTag> = [
  "PostPublished",
  "PostFailed",
  "PostUnconfirmed",
  "PostApprovalRequested",
  "PostApproved",
  "PostRejected",
  "PostCommented",
  "CommentsReceived",
  "RecyclingEnded",
  "FeedStopped",
  "FollowUpsNotSent",
  "FollowUpRuleStopped",
  "CommentRuleStopped",
];

const askedFor: ReadonlyArray<KindTag> = ["VideoGenerationEnded", "SlideshowEnded"];

/** The permission a reader needs to act on what the notice tells. */
export const actorPermissionOf = (kind: Kind): string => actors[kind._tag];

/** Whether the notice is about posts, which their author hears of whatever their role. */
export const isAboutPost = (kind: Kind): boolean => aboutPosts.includes(kind._tag);

/**
 * The permission a reader must hold to be told at all, and again when the
 * email goes: to read posts, for a post's; to read the inbox, for comments
 * and messages; to act, for the rest.
 */
export const readerPermissionOf = (kind: Kind): string => {
  if (
    kind._tag === "CommentsReceived" ||
    kind._tag === "MessagesReceived" ||
    kind._tag === "CommentRuleStopped"
  ) {
    return readInbox;
  }
  return isAboutPost(kind) ? readPosts : actorPermissionOf(kind);
};

/**
 * A post that did not go out because its social account must be reconnected: the
 * social account's own `SocialAccountReconnectRequired`, once per break, tells whoever
 * may reconnect it.
 */
export const awaitsReconnect = (kind: Kind): boolean =>
  kind._tag === "PostFailed" && kind.reason === "tokenExpired";

/** The permission that names who gets a social account's reconnect emails. */
export const reconnectPermission = connectSocialAccounts;

/** A member of the workspace who could be told, as the members' directory answers now. */
export interface Candidate {
  readonly userId: UserId;
  /** Their role holds what the kind asks to act (`actorPermissionOf`). */
  readonly mayAct: boolean;
  /** They chose to hear of every post, not only their own. */
  readonly followsEveryPost: boolean;
}

/**
 * Who is told, among the candidates (every member who may read what the
 * notice is about):
 *
 * - a video or a slide video: the member who asked for it alone, while
 *   they may still upload;
 * - not about a post: every member who may act;
 * - every member who may act hears when `everyoneWhoMayAct` says so, and
 *   for an approval asked for, besides those who follow the post;
 * - a post whose author is no longer a member, or that has none and no
 *   followers: every member who may act;
 * - otherwise: the author, the followers, and those who may act and chose
 *   to hear of every post.
 *
 * Whoever did it (`except`) is never told.
 */
export const recipientsOf = (
  kind: Kind,
  audience: Audience,
  candidates: ReadonlyArray<Candidate>,
): ReadonlyArray<UserId> => {
  const author = candidates.some((c) => c.userId === audience.author) ? audience.author : null;
  const follows = (c: Candidate) => c.userId === author || audience.followers.includes(c.userId);
  const hears = (c: Candidate): boolean => {
    if (c.userId === audience.except) return false;
    if (askedFor.includes(kind._tag)) return c.mayAct && c.userId === author;
    if (!isAboutPost(kind)) return c.mayAct;
    if (audience.everyoneWhoMayAct || kind._tag === "PostApprovalRequested")
      return c.mayAct || follows(c);
    if (author === null && audience.followers.length === 0) return c.mayAct;
    return follows(c) || (c.mayAct && c.followsEveryPost);
  };
  return candidates
    .values()
    .filter(hears)
    .map((c) => c.userId)
    .toArray();
};
