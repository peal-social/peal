import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";
import { docsLink, tagLabel } from "./docs-link.ts";
import {
  AttachmentNotSupported,
  commandHeaders,
  CommentGone,
  CommentNotFound,
  ConsentNeeded,
  IdempotencyKeyReused,
  InvalidCursor,
  MessagesOff,
  ModerationPending,
  ModerationUnavailable,
  NotUnconfirmed,
  PinPending,
  PinUnavailable,
  PrivateReplyExists,
  PrivateReplyNotPossible,
  PrivateReplyUnavailable,
  ReactionPending,
  ReactionUnavailable,
  ReplyEmpty,
  ReplyNotFound,
  ReplyPending,
  ReplyTooLong,
  ReplyUnavailable,
  ThreadNotFound,
  workspaceErrors,
  workspaceHeaders,
} from "./Errors.ts";
import { nextCursor, pageQuery } from "./Page.ts";
import { PlatformSchema } from "./platform.ts";

// The workspace's inbox comments, `/api/v1/inbox/comments`: list commented
// posts, read comments and nested replies, post public replies or top-level
// comments, hide/unhide, delete, send private replies, archive/reopen, and
// confirm unconfirmed replies.

/** Default page size for comment threads and comments lists, paired with `peal-domain-inbox/Page`. */
export const defaultCommentPageSize = 30;
/** Maximum page size for comment threads and comments lists, paired with `peal-domain-inbox/Page`. */
export const maxCommentPageSize = 100;
/** Maximum character length of a comment reply across platforms, paired with `peal-domain-inbox/Comment/Reply`. */
export const maxCommentReplyLength = 5_000;

export const InboxThreadStatusSchema = Schema.Literals(["open", "archived"]).annotate({
  identifier: "InboxThreadStatus",
  description:
    "`open` while the thread has unarchived comments (or is still reading with none yet); `archived` once every comment is archived or reading ended with none.",
});

export const ThreadTrackingStatusSchema = Schema.Literals(["reading", "ended"]).annotate({
  identifier: "ThreadTrackingStatus",
  description:
    "`reading` while Peal polls this post for new comments; `ended` once polling stopped.",
});

export const CommentThreadSchema = Schema.Struct({
  id: Schema.String.annotate({
    description:
      "The thread's identifier in Peal (pass as `{postId}` to read or act on this thread).",
  }),
  postId: Schema.NullOr(Schema.String).annotate({
    description:
      "The Peal post id when published through Peal; null for posts published outside Peal.",
  }),
  platformPostId: Schema.String.annotate({ description: "The post's id on its social platform." }),
  socialAccountId: Schema.String.annotate({
    description: "The connected social account that owns this post.",
  }),
  platform: PlatformSchema.annotateKey({
    description: "The social platform the post lives on.",
  }),
  publishedAt: Schema.DateTimeUtc.annotate({ description: "When the post went live." }),
  status: InboxThreadStatusSchema.annotateKey({
    description: "Whether the thread is `open` or `archived`.",
  }),
  tracking: ThreadTrackingStatusSchema.annotateKey({
    description: "Whether Peal is still polling this post (`reading`) or stopped (`ended`).",
  }),
  commentCount: Schema.Int.annotate({
    description: "Shown comments written by others on this post.",
  }),
  unansweredCount: Schema.Int.annotate({ description: "Comments neither answered nor archived." }),
  lastCommentAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description:
      "When the most recent shown comment from others was written; null when none exist.",
  }),
  isAd: Schema.Boolean.annotate({ description: "Whether this thread belongs to an ad creative." }),
  adId: Schema.NullOr(Schema.String).annotate({
    description: "Platform ad identifier when `isAd` is true; null for organic posts.",
  }),
}).annotate({
  identifier: "CommentThread",
  description: "One commented post on one social account, with its comment counts and status.",
});

export const AccountPartialFailureReasonSchema = Schema.Literals([
  "reconnectNeeded",
  "disabled",
]).annotate({
  identifier: "AccountPartialFailureReason",
  description:
    "Why comments for a social account could not be refreshed: `reconnectNeeded` (expired or revoked token) or `disabled` (account turned off).",
});

export const AccountPartialFailureSchema = Schema.Struct({
  socialAccountId: Schema.String.annotate({
    description: "The social account whose comments may be stale.",
  }),
  platform: PlatformSchema.annotateKey({
    description: "The social platform of the affected account.",
  }),
  reason: AccountPartialFailureReasonSchema.annotateKey({
    description: "Why the account could not be refreshed.",
  }),
}).annotate({
  identifier: "AccountPartialFailure",
  description:
    "Metadata for a connected social account that needs attention while listing comments.",
});

export const CommentThreadPageSchema = Schema.Struct({
  items: Schema.Array(CommentThreadSchema).annotate({
    description: "The commented posts on this page, newest first.",
  }),
  nextCursor,
  partialFailures: Schema.Array(AccountPartialFailureSchema).annotate({
    description:
      "Connected accounts matching the query whose comments could not be refreshed (e.g. reconnect needed).",
  }),
}).annotate({
  identifier: "CommentThreadPage",
  description:
    "One page of commented posts, plus partial-failure metadata for accounts needing reconnect.",
});

export const CommentAuthorSchema = Schema.Struct({
  platformId: Schema.String.annotate({ description: "The author's platform identifier." }),
  handle: Schema.String.annotate({
    description: "The author's public handle (may be empty on platforms without handles).",
  }),
  displayName: Schema.NullOr(Schema.String).annotate({
    description: "The author's display name, when provided by the platform.",
  }),
}).annotate({
  identifier: "CommentAuthor",
  description: "Public author information as reported by the social platform.",
});

export const OutgoingReplyStatusSchema = Schema.Literals([
  "pending",
  "sent",
  "failed",
  "unconfirmed",
]).annotate({
  identifier: "OutgoingReplyStatus",
  description:
    "Delivery state of a reply sent through Peal: `pending`, `sent`, `failed`, or `unconfirmed` (network outcome unknown; confirm via `/confirm`).",
});

export const OutgoingReplySchema = Schema.Struct({
  id: Schema.String.annotate({ description: "Peal's unique reply identifier." }),
  text: Schema.String.annotate({ description: "The text sent by the workspace." }),
  status: OutgoingReplyStatusSchema.annotateKey({
    description: "Current delivery status of this reply.",
  }),
  writtenAt: Schema.DateTimeUtc.annotate({ description: "When the reply was queued in Peal." }),
  settledAt: Schema.NullOr(Schema.DateTimeUtc).annotate({
    description: "When the reply reached a terminal or unconfirmed state; null while pending.",
  }),
  platformReplyId: Schema.NullOr(Schema.String).annotate({
    description: "The reply's id on the social platform once sent; null otherwise.",
  }),
  permalink: Schema.NullOr(Schema.String).annotate({
    description: "Public URL to the reply once sent, when the platform provides one.",
  }),
  failureReason: Schema.NullOr(Schema.String).annotate({
    description: "Machine-readable failure reason when `status` is `failed`; null otherwise.",
  }),
  unconfirmedReason: Schema.NullOr(Schema.String).annotate({
    description: "Machine-readable doubt reason when `status` is `unconfirmed`; null otherwise.",
  }),
}).annotate({
  identifier: "OutgoingReply",
  description: "A public reply initiated through Peal and its at-most-once delivery status.",
});

export const YouTubeModerationStatusSchema = Schema.Literals([
  "published",
  "heldForReview",
  "rejected",
]).annotate({
  identifier: "YouTubeModerationStatus",
  description:
    "Explicit YouTube comment moderation status: `published`, `heldForReview`, or `rejected`.",
});

const commentItemFields = {
  id: Schema.String.annotate({ description: "URL-safe comment identifier for Peal API routes." }),
  platformCommentId: Schema.String.annotate({
    description: "The comment's raw identifier on the social platform.",
  }),
  parentId: Schema.NullOr(Schema.String).annotate({
    description: "The platform comment id this comment replies to; null for top-level comments.",
  }),
  author: Schema.NullOr(CommentAuthorSchema).annotate({
    description:
      "Public author information; null once deleted, expired, or withheld by the platform.",
  }),
  fromSocialAccount: Schema.Boolean.annotate({
    description: "Whether the connected social account itself authored this comment.",
  }),
  text: Schema.String.annotate({
    description:
      "The comment's text; empty once deleted or expired under platform retention rules.",
  }),
  permalink: Schema.NullOr(Schema.String).annotate({
    description: "Direct web link to the comment, when provided by the platform.",
  }),
  writtenAt: Schema.DateTimeUtc.annotate({
    description: "When the comment was written on the platform.",
  }),
  shown: Schema.Boolean.annotate({ description: "Whether the platform still shows this comment." }),
  expired: Schema.Boolean.annotate({
    description:
      "Whether text and author were cleared to respect platform retention bounds (YouTube 29d, LinkedIn 1d).",
  }),
  answered: Schema.Boolean.annotate({
    description: "Whether the workspace or social account has already answered this comment.",
  }),
  archived: Schema.Boolean.annotate({
    description: "Whether a workspace member archived this comment.",
  }),
  isHidden: Schema.Boolean.annotate({
    description: "Whether the comment is currently hidden on the platform.",
  }),
  isLiked: Schema.Boolean.annotate({
    description: "Whether the connected social account currently likes this comment.",
  }),
  isPinned: Schema.Boolean.annotate({
    description:
      "Whether the comment is currently pinned to the top of the post (TikTok Business).",
  }),
  /** Explicit YouTube moderation status when set (`published`, `heldForReview`, or `rejected`); null otherwise. */
  moderationStatus: Schema.NullOr(YouTubeModerationStatusSchema).annotateKey({
    description:
      "Explicit YouTube moderation status when set (`published`, `heldForReview`, or `rejected`); null otherwise.",
  }),
  canReply: Schema.Boolean.annotate({
    description: "Whether the connected account can currently post a public reply to this comment.",
  }),
  canHide: Schema.Boolean.annotate({
    description: "Whether the connected account can currently hide or unhide this comment.",
  }),
  canDelete: Schema.Boolean.annotate({
    description: "Whether the connected account can currently delete this comment.",
  }),
  canLike: Schema.Boolean.annotate({
    description: "Whether the connected account can currently like or unlike this comment.",
  }),
  canPin: Schema.Boolean.annotate({
    description:
      "Whether the connected account can currently pin or unpin this top-level comment (TikTok Business).",
  }),
  canPrivateReply: Schema.Boolean.annotate({
    description:
      "Whether the connected account can currently send a one-time private reply to this comment's author.",
  }),
  outgoingReplies: Schema.Array(OutgoingReplySchema).annotate({
    description: "Public replies initiated through Peal for this comment.",
  }),
};

export const CommentReplySchema = Schema.Struct(commentItemFields).annotate({
  identifier: "CommentReply",
  description: "A nested reply under a top-level comment.",
});

export const CommentSchema = Schema.Struct({
  ...commentItemFields,
  replies: Schema.Array(CommentReplySchema).annotate({
    description: "Nested replies under this comment.",
  }),
}).annotate({
  identifier: "Comment",
  description: "A comment on a post, with nested replies, capabilities, and moderation state.",
});

export const PostCommentsPageSchema = Schema.Struct({
  thread: CommentThreadSchema.annotateKey({
    description: "The resolved comment thread metadata.",
  }),
  items: Schema.Array(CommentSchema).annotate({
    description: "Comments and nested replies on this page, newest first.",
  }),
  postComments: Schema.Array(OutgoingReplySchema).annotate({
    description: "Top-level comments initiated through Peal directly on this post.",
  }),
  nextCursor,
}).annotate({
  identifier: "PostCommentsPage",
  description: "One page of comments and nested replies for a post.",
});

export const CreateCommentReplySchema = Schema.Struct({
  text: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(maxCommentReplyLength),
  ).annotate({ description: "The text of the reply or top-level comment." }),
  commentId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "The comment id to reply to. Omit to post a top-level comment directly under the post.",
    }),
  ),
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Disambiguates the social account when `{postId}` is a multi-channel Peal post, or identifies the account when attaching an external post on demand.",
    }),
  ),
  platformPostId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Optional platform post id for posts published outside Peal (use alongside `socialAccountId`, especially when the platform id contains slashes such as Bluesky AT-URIs).",
    }),
  ),
  attachmentUrl: Schema.optionalKey(
    Schema.String.annotate({
      description: "Optional public HTTPS photo URL to attach to the comment (Facebook only).",
    }),
  ),
}).annotate({
  identifier: "CreateCommentReply",
  description: "Request body for replying to a comment or posting a top-level comment on a post.",
});

export const CommentReplyAcceptedSchema = Schema.Struct({
  replyId: Schema.String.annotate({
    description:
      "Peal's unique reply identifier (use with `/confirm` if status becomes `unconfirmed`).",
  }),
  commentId: Schema.NullOr(Schema.String).annotate({
    description: "The comment id replied to; null when posting a top-level comment on the post.",
  }),
  threadId: Schema.String.annotate({ description: "The thread identifier." }),
  status: OutgoingReplyStatusSchema.annotateKey({
    description: "Current delivery status of the queued reply.",
  }),
  platformReplyId: Schema.NullOr(Schema.String).annotate({
    description: "The platform reply id if already sent; null while pending.",
  }),
  permalink: Schema.NullOr(Schema.String).annotate({
    description: "Public link to the reply if already sent; null otherwise.",
  }),
}).annotate({
  identifier: "CommentReplyAccepted",
  description:
    "Receipt for a public comment reply or top-level comment queued for at-most-once delivery.",
});

export const CommentModerationActionSchema = Schema.Literals(["hide", "unhide", "delete"]).annotate(
  {
    identifier: "CommentModerationAction",
    description: "Moderation action requested on a comment: `hide`, `unhide`, or `delete`.",
  },
);

export const CommentModerationStatusSchema = Schema.Literals([
  "pending",
  "done",
  "failed",
]).annotate({
  identifier: "CommentModerationStatus",
  description: "Status of the moderation request on the platform.",
});

export const CommentModerationResultSchema = Schema.Struct({
  commentId: Schema.String.annotate({ description: "The URL-safe comment identifier." }),
  threadId: Schema.String.annotate({ description: "The thread identifier." }),
  action: CommentModerationActionSchema.annotateKey({
    description: "The moderation action applied or requested.",
  }),
  status: CommentModerationStatusSchema.annotateKey({
    description: "Whether the moderation request is pending, done, or failed.",
  }),
}).annotate({
  identifier: "CommentModerationResult",
  description: "Result of hiding, unhiding, or deleting a comment.",
});

export const SetCommentModerationStatusSchema = Schema.Struct({
  status: YouTubeModerationStatusSchema.annotateKey({
    description: "Target YouTube moderation status: `published`, `heldForReview`, or `rejected`.",
  }),
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description: "Disambiguates the social account when `{postId}` is a multi-channel Peal post.",
    }),
  ),
  platformPostId: Schema.optionalKey(
    Schema.String.annotate({
      description: "Optional platform post id for posts published outside Peal.",
    }),
  ),
}).annotate({
  identifier: "SetCommentModerationStatus",
  description: "Request body for setting a YouTube comment's explicit moderation status.",
});

export const CommentModerationStatusResultSchema = Schema.Struct({
  commentId: Schema.String.annotate({ description: "The URL-safe comment identifier." }),
  threadId: Schema.String.annotate({ description: "The thread identifier." }),
  moderationStatus: YouTubeModerationStatusSchema.annotateKey({
    description: "The YouTube moderation status requested.",
  }),
  status: CommentModerationStatusSchema.annotateKey({
    description: "Whether the moderation request is pending, done, or failed.",
  }),
}).annotate({
  identifier: "CommentModerationStatusResult",
  description: "Result of setting a YouTube comment's explicit moderation status.",
});

export const ReactionActionSchema = Schema.Literals(["like", "unlike"]).annotate({
  identifier: "ReactionAction",
  description: "Reaction action requested: `like` or `unlike`.",
});

export const CommentReactionResultSchema = Schema.Struct({
  commentId: Schema.String.annotate({ description: "The URL-safe comment identifier." }),
  threadId: Schema.String.annotate({ description: "The thread identifier." }),
  action: ReactionActionSchema.annotateKey({
    description: "The reaction action applied or requested.",
  }),
  status: CommentModerationStatusSchema.annotateKey({
    description: "Whether the reaction request is pending, done, or failed.",
  }),
}).annotate({
  identifier: "CommentReactionResult",
  description: "Result of liking or unliking a comment.",
});

export const PostReactionResultSchema = Schema.Struct({
  threadId: Schema.String.annotate({ description: "The thread identifier." }),
  action: ReactionActionSchema.annotateKey({
    description: "The reaction action applied or requested.",
  }),
  status: CommentModerationStatusSchema.annotateKey({
    description: "Whether the reaction request is pending, done, or failed.",
  }),
}).annotate({
  identifier: "PostReactionResult",
  description: "Result of liking or unliking a post.",
});

export const PinActionSchema = Schema.Literals(["pin", "unpin"]).annotate({
  identifier: "PinAction",
  description: "Pin action requested on a comment: `pin` or `unpin`.",
});

export const CommentPinResultSchema = Schema.Struct({
  commentId: Schema.String.annotate({ description: "The URL-safe comment identifier." }),
  threadId: Schema.String.annotate({ description: "The thread identifier." }),
  action: PinActionSchema.annotateKey({
    description: "The pin action applied or requested.",
  }),
  status: CommentModerationStatusSchema.annotateKey({
    description: "Whether the pin request is pending, done, or failed.",
  }),
}).annotate({
  identifier: "CommentPinResult",
  description: "Result of pinning or unpinning a comment.",
});

export const CreatePrivateReplySchema = Schema.Struct({
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2_000)).annotate({
    description: "The private message text sent to the comment's author.",
  }),
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description: "Disambiguates the social account when `{postId}` is a multi-channel Peal post.",
    }),
  ),
}).annotate({
  identifier: "CreatePrivateReply",
  description: "Request body for sending a one-time private reply to a comment's author.",
});

export const PrivateReplyAcceptedSchema = Schema.Struct({
  replyId: Schema.String.annotate({ description: "Peal's unique private reply identifier." }),
  commentId: Schema.String.annotate({ description: "The URL-safe comment identifier." }),
  threadId: Schema.String.annotate({ description: "The thread identifier." }),
  status: OutgoingReplyStatusSchema.annotateKey({
    description: "Current delivery status of the private reply.",
  }),
}).annotate({
  identifier: "PrivateReplyAccepted",
  description: "Receipt for a one-time private reply queued for at-most-once delivery.",
});

export const CommentArchiveResultSchema = Schema.Struct({
  commentId: Schema.String.annotate({ description: "The URL-safe comment identifier." }),
  threadId: Schema.String.annotate({ description: "The thread identifier." }),
  archived: Schema.Boolean.annotate({
    description: "Whether the comment is now archived (`true`) or open (`false`).",
  }),
}).annotate({
  identifier: "CommentArchiveResult",
  description: "Result of archiving or reopening a comment.",
});

export const ConfirmCommentReplySchema = Schema.Struct({
  replyId: Schema.String.annotate({ description: "The unconfirmed reply id to settle." }),
  found: Schema.Boolean.annotate({
    description: "`true` if the reply appeared on the platform; `false` if it never went out.",
  }),
  private: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "Set `true` when confirming a private reply instead of a public reply.",
    }),
  ),
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description: "Disambiguates the social account when `{postId}` is a multi-channel Peal post.",
    }),
  ),
}).annotate({
  identifier: "ConfirmCommentReply",
  description: "Request body for settling an unconfirmed public or private reply.",
});

export const ConfirmReplyResultSchema = Schema.Struct({
  commentId: Schema.NullOr(Schema.String).annotate({
    description: "The URL-safe comment identifier (or null for a top-level post comment).",
  }),
  threadId: Schema.String.annotate({ description: "The thread identifier." }),
  replyId: Schema.String.annotate({ description: "The settled reply identifier." }),
  /** Final settled status: `sent` when `found: true`, `failed` when `found: false`. */
  status: Schema.Literals(["sent", "failed"]).annotate({
    description: "Final settled status of the reply.",
  }),
}).annotate({
  identifier: "ConfirmReplyResult",
  description: "Result of confirming an unconfirmed reply.",
});

const listQuery = {
  ...pageQuery(maxCommentPageSize),
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description: "Filter threads to one connected social account.",
    }),
  ),
  platform: Schema.optionalKey(
    PlatformSchema.annotateKey({
      description: "Filter threads to one social platform.",
    }),
  ),
  minComments: Schema.optionalKey(
    Schema.NumberFromString.pipe(
      Schema.decodeTo(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
    ).annotate({
      description: "Only return posts with at least this many shown comments from others.",
    }),
  ),
  since: Schema.optionalKey(
    Schema.DateTimeUtc.annotate({
      description:
        "Only return posts whose latest comment (or publish time when none) is at or after this ISO-8601 UTC instant.",
    }),
  ),
  status: Schema.optionalKey(
    InboxThreadStatusSchema.annotateKey({
      description: "Filter by inbox status: `open` or `archived`.",
    }),
  ),
  isAd: Schema.optionalKey(
    Schema.Literals(["true", "false"]).annotate({
      description: "Filter to paid ad threads (`true`) or organic post threads (`false`).",
    }),
  ),
};

const postScopeQuery = {
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Disambiguates a multi-channel Peal post, or names the connected social account when reading/acting on an external post published outside Peal.",
    }),
  ),
  platformPostId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Optional platform post identifier for posts published outside Peal (use with `socialAccountId`, e.g. with `{postId}=external` for slash-bearing ids like Bluesky AT-URIs).",
    }),
  ),
};

const getCommentsQuery = {
  ...pageQuery(maxCommentPageSize),
  ...postScopeQuery,
};

const postParams = {
  postId: Schema.String.annotate({
    description:
      "A thread id (`id` from list comments), Peal post id, platform post id (with `socialAccountId`), or `external` when `platformPostId` is passed in the query/body.",
  }),
};

const commentParams = {
  ...postParams,
  commentId: Schema.String.annotate({
    description: "The URL-safe comment id (`id` from list post comments) or platform comment id.",
  }),
};

export class CommentsGroup extends HttpApiGroup.make("comments")
  .add(
    HttpApiEndpoint.get("list", "/", {
      headers: workspaceHeaders,
      query: listQuery,
      success: CommentThreadPageSchema,
      error: [...workspaceErrors, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List commented posts",
        description: `Lists the workspace's commented posts and threads, newest first, ${defaultCommentPageSize} a page unless \`limit\` says otherwise. Filter by \`socialAccountId\`, \`platform\`, \`minComments\`, \`since\`, or \`status\` (\`open\`/\`archived\`). Includes \`partialFailures\` when any matching account needs reconnect. Needs \`inbox:read\`.`,
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("get", "/:postId", {
      headers: workspaceHeaders,
      params: postParams,
      query: getCommentsQuery,
      success: PostCommentsPageSchema,
      error: [...workspaceErrors, ThreadNotFound, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List comments on a post",
        description:
          "Lists comments and nested replies under one post, with author info, moderation state, outgoing reply statuses, and per-comment capabilities (`canReply`, `canHide`, `canDelete`, `canPrivateReply`). Needs `inbox:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("reply", "/:postId", {
      headers: commandHeaders,
      params: postParams,
      payload: CreateCommentReplySchema,
      success: CommentReplyAcceptedSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        CommentNotFound,
        CommentGone,
        ReplyEmpty,
        ReplyTooLong,
        ReplyPending,
        ReplyUnavailable,
        AttachmentNotSupported,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Reply to a comment or post a top-level comment",
        description:
          "Replies to a comment when `commentId` is provided, or posts a top-level comment on the post when omitted. Uses at-most-once delivery with `Idempotency-Key` support and optional Facebook photo attachments (`attachmentUrl`). Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("hide", "/:postId/:commentId/hide", {
      headers: commandHeaders,
      params: commentParams,
      query: postScopeQuery,
      success: CommentModerationResultSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        CommentNotFound,
        CommentGone,
        ModerationUnavailable,
        ModerationPending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Hide a comment",
        description:
          "Hides a comment on platforms that support hiding. Idempotent if the comment is already hidden. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("unhide", "/:postId/:commentId/hide", {
      headers: commandHeaders,
      params: commentParams,
      query: postScopeQuery,
      success: CommentModerationResultSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        CommentNotFound,
        CommentGone,
        ModerationUnavailable,
        ModerationPending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Unhide a comment",
        description:
          "Shows a previously hidden comment again on platforms that support hiding. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("remove", "/:postId/:commentId", {
      headers: commandHeaders,
      params: commentParams,
      query: postScopeQuery,
      success: CommentModerationResultSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        CommentNotFound,
        CommentGone,
        ModerationUnavailable,
        ModerationPending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete a comment",
        description:
          "Deletes a comment on platforms that permit apps to delete it (any comment on Instagram, Facebook, LinkedIn organization pages, and TikTok; own comments on X, Threads, YouTube, Bluesky, and Mastodon). Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("like", "/:postId/:commentId/like", {
      headers: commandHeaders,
      params: commentParams,
      query: postScopeQuery,
      success: CommentReactionResultSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        CommentNotFound,
        CommentGone,
        ReactionUnavailable,
        ReactionPending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Like a comment",
        description:
          "Likes a comment on platforms that support comment likes (Instagram via Facebook Login, Facebook, X, LinkedIn, Bluesky, TikTok). Idempotent if already liked. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("unlike", "/:postId/:commentId/like", {
      headers: commandHeaders,
      params: commentParams,
      query: postScopeQuery,
      success: CommentReactionResultSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        CommentNotFound,
        CommentGone,
        ReactionUnavailable,
        ReactionPending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Unlike a comment",
        description:
          "Removes the connected social account's like from a comment. Idempotent if not liked. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("pin", "/:postId/:commentId/pin", {
      headers: commandHeaders,
      params: commentParams,
      query: postScopeQuery,
      success: CommentPinResultSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        CommentNotFound,
        CommentGone,
        PinUnavailable,
        PinPending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Pin a comment",
        description:
          "Pins a top-level comment to the top of a post on TikTok Business. Idempotent if already pinned. Returns `pin_unavailable` (409) on platforms without a pin API. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("unpin", "/:postId/:commentId/pin", {
      headers: commandHeaders,
      params: commentParams,
      query: postScopeQuery,
      success: CommentPinResultSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        CommentNotFound,
        CommentGone,
        PinUnavailable,
        PinPending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Unpin a comment",
        description:
          "Unpins a previously pinned comment on TikTok Business. Idempotent if not pinned. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("setModerationStatus", "/:postId/:commentId/moderation", {
      headers: commandHeaders,
      params: commentParams,
      payload: SetCommentModerationStatusSchema,
      success: CommentModerationStatusResultSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        CommentNotFound,
        CommentGone,
        ModerationUnavailable,
        ModerationPending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Set YouTube comment moderation status",
        description:
          "Sets a YouTube comment's explicit moderation status (`published`, `heldForReview`, or `rejected`). Returns `moderation_unavailable` (409) on non-YouTube platforms. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("privateReply", "/:postId/:commentId/private-reply", {
      headers: commandHeaders,
      params: commentParams,
      payload: CreatePrivateReplySchema,
      success: PrivateReplyAcceptedSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        CommentNotFound,
        PrivateReplyNotPossible,
        MessagesOff,
        PrivateReplyUnavailable,
        ConsentNeeded,
        ReplyEmpty,
        ReplyTooLong,
        PrivateReplyExists,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Send a private reply to a comment author",
        description:
          "Sends a one-time private message to a comment's author on Instagram or Facebook Pages within the 7-day window. Returns deterministic 409 errors (`private_reply_exists`, `private_reply_not_possible`, `messages_off`) when already sent, outside the window, or messaging is off. Needs `messages:send`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("archive", "/:postId/:commentId/archive", {
      headers: commandHeaders,
      params: commentParams,
      query: postScopeQuery,
      success: CommentArchiveResultSchema,
      error: [...workspaceErrors, ThreadNotFound, CommentNotFound, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Archive a comment",
        description: "Marks a comment as archived in the workspace inbox. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("reopen", "/:postId/:commentId/archive", {
      headers: commandHeaders,
      params: commentParams,
      query: postScopeQuery,
      success: CommentArchiveResultSchema,
      error: [...workspaceErrors, ThreadNotFound, CommentNotFound, IdempotencyKeyReused],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Reopen an archived comment",
        description:
          "Reopens a previously archived comment in the workspace inbox. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("confirm", "/:postId/:commentId/confirm", {
      headers: commandHeaders,
      params: commentParams,
      payload: ConfirmCommentReplySchema,
      success: ConfirmReplyResultSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        CommentNotFound,
        ReplyNotFound,
        NotUnconfirmed,
        ConsentNeeded,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Confirm an unconfirmed reply",
        description:
          'Settles a public or private reply left in `unconfirmed` state after an ambiguous platform response. Set `found: true` if the reply landed on the platform, or `found: false` to mark it failed and refund its allowance. Pass `commentId: "post"` to confirm an unconfirmed top-level post comment. Needs `inbox:reply` (or `messages:send` when `private: true`).',
      }),
    ),
  )
  .prefix("/api/v1/inbox/comments")
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Read commented posts (including posts published outside Peal and paid ads), inspect comment threads and nested replies, reply publicly or privately, moderate (hide/unhide/delete), archive, and settle unconfirmed deliveries across connected social networks.",
      externalDocs: docsLink("/peal-api/inbox#comments", "Comments API"),
      override: tagLabel("Comments"),
    }),
  ) {}

const adParams = {
  adId: Schema.String.annotate({
    description: "The platform ad identifier (for example, a Meta ad id).",
  }),
};

const adCommentParams = {
  ...adParams,
  commentId: Schema.String.annotate({
    description: "The URL-safe comment id (`id` from list ad comments) or platform comment id.",
  }),
};

const adScopeQuery = {
  socialAccountId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Optional connected social account id to associate with the ad creative when multiple accounts share the platform.",
    }),
  ),
};

export class AdCommentsGroup extends HttpApiGroup.make("adComments")
  .add(
    HttpApiEndpoint.get("list", "/:adId/comments", {
      headers: workspaceHeaders,
      params: adParams,
      query: { ...pageQuery(maxCommentPageSize), ...adScopeQuery },
      success: PostCommentsPageSchema,
      error: [...workspaceErrors, ThreadNotFound, InvalidCursor],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "List comments on an ad",
        description:
          "Lists comments and nested replies on a paid ad creative (such as a Meta ad). Resolves and attaches the ad creative's underlying post on demand when an ad account is connected. Needs `inbox:read`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("reply", "/:adId/comments", {
      headers: commandHeaders,
      params: adParams,
      payload: CreateCommentReplySchema,
      success: CommentReplyAcceptedSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        CommentNotFound,
        CommentGone,
        ReplyEmpty,
        ReplyTooLong,
        ReplyPending,
        ReplyUnavailable,
        AttachmentNotSupported,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Reply to an ad comment or comment on an ad",
        description:
          "Replies to a comment on a paid ad when `commentId` is provided, or posts a top-level comment on the ad creative when omitted. Uses at-most-once delivery with `Idempotency-Key` support. Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("delete", "/:adId/comments/:commentId", {
      headers: commandHeaders,
      params: adCommentParams,
      query: adScopeQuery,
      success: CommentModerationResultSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        CommentNotFound,
        CommentGone,
        ModerationPending,
        ModerationUnavailable,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Delete an ad comment",
        description:
          "Deletes a comment on a paid ad creative where supported by the platform. Needs `inbox:reply`.",
      }),
    ),
  )
  .prefix("/api/v1/ads")
  .annotateMerge(
    OpenApi.annotations({
      description:
        "Read, reply to, and delete comments on paid ad creatives (such as Meta ads) connected to the workspace.",
      externalDocs: docsLink("/peal-api/inbox#comments", "Comments API"),
      override: tagLabel("Ad comments"),
    }),
  ) {}

export class InboxPostsGroup extends HttpApiGroup.make("inboxPosts")
  .add(
    HttpApiEndpoint.post("like", "/:postId/like", {
      headers: commandHeaders,
      params: postParams,
      query: postScopeQuery,
      success: PostReactionResultSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        ReactionUnavailable,
        ReactionPending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Like a post",
        description:
          "Likes a post on platforms that support post likes (Instagram via Facebook Login, Facebook, X, LinkedIn, Bluesky). Accepts a thread id, Peal post id, or external post (`platformPostId` + `socialAccountId`). Needs `inbox:reply`.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("unlike", "/:postId/like", {
      headers: commandHeaders,
      params: postParams,
      query: postScopeQuery,
      success: PostReactionResultSchema,
      error: [
        ...workspaceErrors,
        ThreadNotFound,
        ReactionUnavailable,
        ReactionPending,
        IdempotencyKeyReused,
      ],
    }).annotateMerge(
      OpenApi.annotations({
        summary: "Unlike a post",
        description:
          "Removes the connected social account's like from a post. Idempotent if not liked. Needs `inbox:reply`.",
      }),
    ),
  )
  .prefix("/api/v1/inbox/posts")
  .annotateMerge(
    OpenApi.annotations({
      description: "React to posts (like / unlike) across connected social networks.",
      externalDocs: docsLink("/peal-api/inbox#comments", "Comments API"),
      override: tagLabel("Inbox posts"),
    }),
  ) {}
