import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CommentId } from "./Comment/Comment.id.ts";
import { ReplyId } from "./Comment/Reply.id.ts";
import { FailureReason } from "./Comment/Reply.ts";
import { ConversationId } from "./Conversation/Conversation.id.ts";
import { MessageId } from "./Conversation/Message.id.ts";
import { ModerationAction, PinAction, Platform, ReactionAction } from "./Platform.ts";
import { ReviewId } from "./Review/Review.id.ts";
import { ThreadId } from "./Thread/Thread.id.ts";

/** The platform refused the reply, or the call never reached it: nothing went out. */
export class ReplyRefused extends Domain.Rejection("ReplyRefused", { reason: FailureReason }) {}

/**
 * One call about one reply. Ids only: the gate reads the reply's text from
 * the `Outgoing` view and the comment's platform id from the comments'
 * store, so neither the reply nor the comment travels in a saga's payload,
 * the gate's messages or the cluster's tables. Whatever the adapter sends
 * is derived from `replyId` and `startedAt`, which every run of the call
 * shares (Mastodon's idempotency key is the reply's id; Bluesky's record
 * key comes from both).
 */
const CallArgs = {
  socialAccountId: SocialAccountId,
  commentId: CommentId,
  replyId: ReplyId,
  startedAt: Schema.DateTimeUtc,
};

/** One call about one reply to a review: ids only, the gate reads the text from `ReviewOutgoing`. */
const ReviewCallArgs = {
  socialAccountId: SocialAccountId,
  reviewId: ReviewId,
  replyId: ReplyId,
  startedAt: Schema.DateTimeUtc,
};

/** One call about one direct message: ids only, the gate reads the text from `MessageOutgoing`. */
const MessageCallArgs = {
  socialAccountId: SocialAccountId,
  conversationId: ConversationId,
  messageId: MessageId,
  startedAt: Schema.DateTimeUtc,
};

/** One call about a top-level comment on a post: ids only, the gate reads text from `ThreadOutgoing`. */
const PostCommentCallArgs = {
  socialAccountId: SocialAccountId,
  threadId: ThreadId,
  replyId: ReplyId,
  startedAt: Schema.DateTimeUtc,
};

const Sent = Schema.TaggedStruct("Sent", {
  platformReplyId: Schema.String,
  permalink: Schema.NullOr(Schema.String),
});
const Unconfirmed = Schema.TaggedStruct("Unconfirmed", {
  reason: Schema.Literals(["noResponse", "interrupted", "adapterFailure"]),
});

const FollowerCheck = Schema.Union([
  Schema.TaggedStruct("Following", {}),
  Schema.TaggedStruct("NotFollowing", {}),
  Schema.TaggedStruct("Unknown", {}),
]);

/**
 * The social platforms, reached through the social accounts model's gate, one call
 * at a time per social account. The server implements it with the gate and the
 * platform adapters.
 *
 * - `reply` sends a reply under the comment: `Sent`, `Unconfirmed` when the
 *   request may have left and no answer says what became of it (the gate
 *   lost the call), or `ReplyRefused` when nothing went out (the gate did
 *   not take the call: `platformUnavailable`). The gate checks, just before
 *   the request, that the reply is still `Pending` in `Outgoing`, and makes
 *   no request for one that is not.
 * - `findReply` is asked for a call a run began and never saw end. It must
 *   never send blindly: it looks the reply up (by a key the call was made
 *   under, or among the social account's replies under the comment since
 *   `startedAt` less a minute, with its text, exactly one, not one another
 *   reply holds), sends only where the platform keeps the key it was sent
 *   under and proves the first never landed, and answers `ReplyRefused` only
 *   on an answer that proves nothing was made. Anything else, the social account
 *   or the store unreadable included, is `Unconfirmed`.
 * - `replyToReview` puts the location's reply on a review (Google keeps one
 *   a review, and a new one replaces it, so sending again is safe), only
 *   for a review still shown and a location Google verified (`refused`
 *   otherwise).
 * - `findReviewReply` reads the review back, sending nothing: the
 *   location's reply is the reply's text, trimmed (`Shown`), is not
 *   (`NotShown`), or the review could not be read (`Unknown`).
 * - `sendMessage` sends a direct message in a conversation, and
 *   `findMessage` looks one up after a call a run never saw end, as
 *   `reply` and `findReply` do. The gate checks, just before the request,
 *   that the message is still `Pending` in `MessageOutgoing`, that the
 *   social account's messages are still on in its workspace (`messagesOff`
 *   otherwise), and that the conversation is still in the store
 *   (`conversationGone`).
 * - `replyPrivately` sends the comment's author the one private reply the
 *   platform allows (Meta's), and `findPrivateReply` looks one up, never
 *   sending; the gate checks the reply is still pending in `Outgoing`,
 *   the comment still shown, and the social account's messages still on.
 * - `moderate` hides someone's comment, shows it again, or deletes it: a
 *   state on the platform, so asking twice changes nothing more. A comment
 *   the platform no longer has is `commentGone` for a hide, and done for a
 *   delete.
 * - `withdrawReviewReply` deletes the location's reply to a review: Google
 *   keeps one a review, so deleting twice changes nothing more.
 * - `stopMessages` asks the platform to stop telling the server of the
 *   social account's messages (Meta's webhook subscription), once its
 *   messages are off: a state, done where the platform has none.
 */
export class Gate extends Domain.ExternalSystem(
  "Gate",
  {
    reply: { args: CallArgs, success: Schema.Union([Sent, Unconfirmed]), error: ReplyRefused },
    findReply: { args: CallArgs, success: Schema.Union([Sent, Unconfirmed]), error: ReplyRefused },
    commentOnPost: {
      args: PostCommentCallArgs,
      success: Schema.Union([Sent, Unconfirmed]),
      error: ReplyRefused,
    },
    findPostComment: {
      args: PostCommentCallArgs,
      success: Schema.Union([Sent, Unconfirmed]),
      error: ReplyRefused,
    },
    replyToReview: {
      args: ReviewCallArgs,
      success: Schema.Union([Schema.TaggedStruct("Sent", {}), Unconfirmed]),
      error: ReplyRefused,
    },
    findReviewReply: {
      args: ReviewCallArgs,
      success: Schema.Union([
        Schema.TaggedStruct("Shown", {}),
        Schema.TaggedStruct("NotShown", {}),
        Schema.TaggedStruct("Unknown", {}),
      ]),
    },
    sendMessage: {
      args: MessageCallArgs,
      success: Schema.Union([Sent, Unconfirmed]),
      error: ReplyRefused,
    },
    findMessage: {
      args: MessageCallArgs,
      success: Schema.Union([Sent, Unconfirmed]),
      error: ReplyRefused,
    },
    replyPrivately: {
      args: CallArgs,
      success: Schema.Union([Sent, Unconfirmed]),
      error: ReplyRefused,
    },
    findPrivateReply: {
      args: CallArgs,
      success: Schema.Union([Sent, Unconfirmed]),
      error: ReplyRefused,
    },
    moderate: {
      args: { socialAccountId: SocialAccountId, commentId: CommentId, action: ModerationAction },
      success: {},
      error: ReplyRefused,
    },
    reactComment: {
      args: { socialAccountId: SocialAccountId, commentId: CommentId, action: ReactionAction },
      success: {},
      error: ReplyRefused,
    },
    reactPost: {
      args: { socialAccountId: SocialAccountId, threadId: ThreadId, action: ReactionAction },
      success: {},
      error: ReplyRefused,
    },
    pinComment: {
      args: { socialAccountId: SocialAccountId, commentId: CommentId, action: PinAction },
      success: {},
      error: ReplyRefused,
    },
    withdrawReviewReply: {
      args: { socialAccountId: SocialAccountId, reviewId: ReviewId },
      success: {},
      error: ReplyRefused,
    },
    stopMessages: { args: { socialAccountId: SocialAccountId }, success: {}, error: ReplyRefused },
    /** Checks whether a comment's author follows this Instagram account (IDs only; zero PII). */
    checkFollower: {
      args: { socialAccountId: SocialAccountId, commentId: CommentId },
      success: FollowerCheck,
    },
    /** Checks whether a DM conversation's participant follows this Instagram account (IDs only; zero PII). */
    checkFollowerByConversation: {
      args: { socialAccountId: SocialAccountId, conversationId: ConversationId },
      success: FollowerCheck,
    },
    /** Reads a nudged thread's comments through the runner's gate and records the read on the thread. */
    readThread: {
      args: {
        threadId: ThreadId,
        workspaceId: WorkspaceId,
        socialAccountId: SocialAccountId,
        platform: Platform,
        platformPostId: Schema.String,
      },
      success: {},
    },
  },
  {
    description:
      "The social platforms, through the connected social accounts' gate: send a reply, or find out what became of one.",
  },
) {}
