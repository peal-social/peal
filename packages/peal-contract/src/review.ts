import { Schema } from "effect";
import {
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
  OpenApi,
} from "effect/http-api";

import { ApprovalChanged } from "./approval-changed.ts";
import { ApprovalNotPending } from "./approval-not-pending.ts";
import { Authentication } from "./authentication.ts";
import { CommentInvalid } from "./comment-invalid.ts";
import { CommentNotFound } from "./comment-not-found.ts";
import { docsLink } from "./docs-link.ts";
import { Forbidden } from "./forbidden.ts";
import { InstantSchema } from "./instant.ts";
import { MediaKindSchema } from "./media.ts";
import { PlanLimitReached } from "./plan-limit-reached.ts";
import { PlatformSchema } from "./platform.ts";
import { PollSchema } from "./poll.ts";
import { PostNotFound } from "./post-not-found.ts";
import { PostNotReviewable } from "./post-not-reviewable.ts";
import { PostScheduleSchema } from "./posts.ts";
import { ReviewLinkAccessSchema } from "./review-link-access.ts";
import { ReviewLinkNotFound } from "./review-link-not-found.ts";
import { TargetOptionsSchema } from "./target-options.ts";
import { TooManyReviewLinks } from "./too-many-review-links.ts";
import { WorkspaceAccess } from "./workspace-access.ts";
import { workspaceHeaders } from "./workspace-header.ts";

/** The longest comment, in characters. */
export const maxCommentLength = 2000;

/** The longest name a visitor gives. */
export const maxVisitorNameLength = 80;

/** The longest selection a comment quotes. */
export const maxQuoteLength = 500;

/** How long a review link works when nobody says, in hours: 14 days. */
export const defaultReviewLinkHours = 336;

/** The longest a review link works, in hours: 90 days. */
export const maxReviewLinkHours = 2160;

/** The most review links of a post that work at once. */
export const maxReviewLinksPerPost = 20;

export const ApprovalPolicySchema = Schema.Literals([
  "never",
  "contributorsAndApplications",
  "always",
]).annotate({
  description:
    "Which of a workspace's posts wait for an approval before they are scheduled. `never`: none. `contributorsAndApplications`: those asked for by a member who may not schedule, or with an API key or an OAuth client such as the command line or an MCP client. `always`: every post, whoever asks.",
  identifier: "ApprovalPolicy",
});

export type ApprovalPolicy = typeof ApprovalPolicySchema.Type;

export const ReviewSettingsSchema = Schema.Struct({
  approvalPolicy: ApprovalPolicySchema.annotateKey({
    description:
      "Which of the workspace's posts wait for an approval before they are scheduled.",
  }),
}).annotate({
  description: "A workspace's review settings.",
  identifier: "ReviewSettings",
});

export type ReviewSettings = typeof ReviewSettingsSchema.Type;

export const ReviewerKindSchema = Schema.Literals([
  "member",
  "apiKey",
  "visitor",
]).annotate({
  description:
    "Who a reviewer is. `member`: a member of the workspace. `apiKey`: an API key of the workspace. `visitor`: someone without an account who came through a review link.",
  identifier: "ReviewerKind",
});

export type ReviewerKind = typeof ReviewerKindSchema.Type;

export const ReviewerSchema = Schema.Struct({
  kind: ReviewerKindSchema.annotateKey({
    description: "What kind of reviewer this is.",
  }),
  linkId: Schema.NullOr(Schema.String.annotate({ format: "uuid" })).annotateKey(
    {
      description:
        "The id of the review link a visitor came through. Null for other reviewers, and to whoever reads through a review link.",
    }
  ),
  name: Schema.NullOr(Schema.String).annotateKey({
    description:
      "A member's name, or the name a visitor gave. Null for an API key, for a member who is gone, and for a visitor's name once Peal no longer keeps it (24 months).",
  }),
  userId: Schema.NullOr(Schema.String.annotate({ format: "uuid" })).annotateKey(
    {
      description:
        "The member's user id. Null for other reviewers, for a member who is gone, and to whoever reads through a review link.",
    }
  ),
}).annotate({
  description: "Who commented on a post, or decided on its approval.",
  identifier: "Reviewer",
});

export type Reviewer = typeof ReviewerSchema.Type;

export const CommentSelectionSchema = Schema.Struct({
  located: Schema.NullOr(
    Schema.Struct({
      end: Schema.Int.annotateKey({
        description: "Where the words end now, just past their last character.",
      }),
      start: Schema.Int.annotateKey({
        description: "Where the words start now.",
      }),
    })
  ).annotateKey({
    description:
      "Where the words are in the text the post has on the channel now. Null once the text no longer holds them: the comment then keeps the quote alone.",
  }),
  quote: Schema.String.annotateKey({
    description: "The words, as they were when the comment was written.",
  }),
  start: Schema.Int.annotateKey({
    description: "Where the words started when the comment was written.",
  }),
}).annotate({
  description:
    "The words of a post's text a comment is about. Positions count UTF-16 code units from the start of the text, from 0.",
  identifier: "CommentSelection",
});

export type CommentSelection = typeof CommentSelectionSchema.Type;

export const CommentAnchorSchema = Schema.Struct({
  channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description:
      "The id of the channel whose version of the post the thread is about.",
  }),
  selection: Schema.NullOr(CommentSelectionSchema).annotateKey({
    description:
      "The words of the post's text on that channel the thread is about. Null when it is about the post on that channel as a whole.",
  }),
}).annotate({
  description:
    "What a thread is about when it is about less than the whole post: the post on one channel, or some words of its text there.",
  identifier: "CommentAnchor",
});

export type CommentAnchor = typeof CommentAnchorSchema.Type;

export const ReviewCommentSchema = Schema.Struct({
  anchor: Schema.NullOr(CommentAnchorSchema).annotateKey({
    description:
      "What the thread is about. Set on a comment that starts a thread about one channel or some words; null on the others.",
  }),
  author: ReviewerSchema.annotateKey({
    description: "Who wrote the comment.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the comment was written, in UTC (ISO 8601).",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The comment's id.",
  }),
  parentId: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the comment that started the thread this one answers. Null on a comment that starts a thread.",
  }),
  postId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the post the comment is on.",
  }),
  resolved: Schema.NullOr(
    Schema.Struct({
      at: InstantSchema.annotateKey({
        description: "When the thread was resolved, in UTC (ISO 8601).",
      }),
      by: ReviewerSchema.annotateKey({
        description: "Who resolved the thread.",
      }),
    })
  ).annotateKey({
    description:
      "Who resolved the thread, and when. Set on the comment that started a thread once the thread is resolved; null otherwise.",
  }),
  text: Schema.String.annotateKey({
    description: "The comment, in plain text.",
  }),
}).annotate({
  description:
    "A comment on a post. A comment without a `parentId` starts a thread, and the others answer it. `text` is plain text: show it as text, never as markup.",
  identifier: "ReviewComment",
});

export type ReviewComment = typeof ReviewCommentSchema.Type;

const nul = String.fromCodePoint(0);

export const isWithoutNul = Schema.makeFilter(
  (text: string) => !text.includes(nul) && text.isWellFormed(),
  {
    expected: "text without NUL characters or unpaired surrogates",
  }
);

export const CommentTextSchema = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(maxCommentLength),
  isWithoutNul
);

export const NewCommentSchema = Schema.Struct({
  anchor: Schema.optionalKey(
    Schema.Struct({
      channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
        description:
          "The id of one of the post's channels, whose version of the post the thread is about.",
      }),
      selection: Schema.optionalKey(
        Schema.Struct({
          quote: Schema.String.check(
            Schema.isNonEmpty(),
            Schema.isMaxLength(maxQuoteLength),
            isWithoutNul
          ).annotateKey({
            description: `The words the thread is about, as the post's text on the channel holds them: 1 to ${String(maxQuoteLength)} characters.`,
          }),
          start: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotateKey(
            {
              description:
                "Where the words start in the post's text on the channel, in UTF-16 code units from 0. The text must hold `quote` there.",
            }
          ),
        })
      ).annotateKey({
        description:
          "Some words of the post's text on the channel. Leave it out for a thread about the post on that channel as a whole.",
      }),
    })
  ).annotateKey({
    description:
      "What the new thread is about: the post on one channel, or some words of its text there. Leave it out for a comment on the whole post, and for an answer.",
  }),
  parentId: Schema.optionalKey(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The id of the comment that started the thread this one answers. Leave it out to start a thread.",
  }),
  text: CommentTextSchema.annotateKey({
    description: `The comment, in plain text: 1 to ${String(maxCommentLength)} characters, without NUL characters.`,
  }),
}).annotate({
  description:
    "A comment to add. With `parentId`, it answers the comment that started a thread, and takes no `anchor`. With `anchor`, it starts a thread about the post on one channel, or about some words of the text the post has there.",
  identifier: "NewComment",
});

export type NewComment = typeof NewCommentSchema.Type;

export const ApprovalStatusSchema = Schema.Literals([
  "pending",
  "approved",
  "changesRequested",
  "withdrawn",
]).annotate({
  description:
    "Where an approval request stands. `pending`: it waits for a decision. `approved`. `changesRequested`: the post went back to draft. `withdrawn`: the post stopped waiting though nobody decided (taken back to draft, cancelled, or scheduled by someone who may).",
  identifier: "ApprovalStatus",
});

export type ApprovalStatus = typeof ApprovalStatusSchema.Type;

export const ApprovalOriginSchema = Schema.Literals([
  "member",
  "apiKey",
  "application",
]).annotate({
  description:
    "How whoever asked for an approval reached Peal. `member`: in the web app. `apiKey`: with an API key. `application`: through an OAuth client acting for a member.",
  identifier: "ApprovalOrigin",
});

export type ApprovalOrigin = typeof ApprovalOriginSchema.Type;

export const ApprovalRequestSchema = Schema.Struct({
  decision: Schema.NullOr(
    Schema.Struct({
      at: InstantSchema.annotateKey({
        description: "When the decision was made, in UTC (ISO 8601).",
      }),
      by: ReviewerSchema.annotateKey({ description: "Who decided." }),
    })
  ).annotateKey({
    description:
      "Who decided, and when. Null until someone approves the post or asks for changes.",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description:
      "The approval request's id. Send it back as `approvalId` to decide.",
  }),
  postId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the post the approval is for.",
  }),
  requestedAt: InstantSchema.annotateKey({
    description: "When the approval was asked for, in UTC (ISO 8601).",
  }),
  requestedBy: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The user id of the member who asked. Null when an API key did, and to whoever reads through a review link.",
  }),
  requestedByName: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The name of the member who asked. Null when an API key did, or when Peal no longer knows the member.",
  }),
  requestedVia: ApprovalOriginSchema.annotateKey({
    description: "How whoever asked reached Peal.",
  }),
  schedule: PostScheduleSchema.annotateKey({
    description: "The time asked for, with the time zone it was chosen in.",
  }),
  status: ApprovalStatusSchema.annotateKey({
    description: "Where the request stands.",
  }),
  subjectHash: Schema.String.annotateKey({
    description:
      "A fingerprint (SHA-256, in hex) of what the post said when the approval was asked for: its text, its media and their alt text, its channels and its options on each. Send it back with `id` to decide.",
  }),
}).annotate({
  description:
    "A request for a post to go out at a time, in a workspace where it needs an approval first, and what was decided: the record of who approved what, and when.",
  identifier: "ApprovalRequest",
});

export type ApprovalRequest = typeof ApprovalRequestSchema.Type;

export const ReviewedMediaSchema = Schema.Struct({
  altText: Schema.String.annotateKey({
    description:
      "The file's alt text. Empty when it has none; a document has none.",
  }),
  kind: Schema.NullOr(MediaKindSchema).annotateKey({
    description:
      "What kind of file it is. Null, as `url` is, for a file that cannot be shown.",
  }),
  mediaId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the file in the workspace's media.",
  }),
  url: Schema.NullOr(Schema.String.annotate({ format: "uri" })).annotateKey({
    description:
      "An address that reads the file from the media store, for two hours. Null for a file that cannot be shown.",
  }),
}).annotate({
  description:
    "An image, a video or a document (a PDF, on LinkedIn) a post shows, as a reviewer sees it.",
  identifier: "ReviewedMedia",
});

export type ReviewedMedia = typeof ReviewedMediaSchema.Type;

export const ReviewedChannelSchema = Schema.Struct({
  channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The channel's id.",
  }),
  followUps: Schema.Array(
    Schema.Struct({
      delaySeconds: Schema.Int.annotateKey({
        description:
          "How many seconds the part waits after the part before it.",
      }),
      media: Schema.Array(ReviewedMediaSchema).annotateKey({
        description: "The files the part shows, in order.",
      }),
      text: Schema.String.annotateKey({ description: "The part's text." }),
    }).annotate({
      description:
        "A part that follows a post on a channel: a reply in its thread, or a comment under it, depending on the platform.",
      identifier: "ReviewedPart",
    })
  ).annotateKey({
    description:
      "The parts that follow the post on the channel, in order, as the channel will receive them. An approval covers them. Empty for a post of one part.",
  }),
  handle: Schema.NullOr(Schema.String).annotateKey({
    description:
      "The account's name on its platform. Null once the channel was disconnected.",
  }),
  media: Schema.optionalKey(Schema.Array(ReviewedMediaSchema)).annotateKey({
    description:
      "The files the post shows on this channel in place of its own `media`, in order. An approval covers them. Left out where the channel shows the post's files.",
  }),
  options: Schema.NullOr(TargetOptionsSchema).annotateKey({
    description:
      "What the post has on this channel that only its platform takes, such as a Pin's link and board, or a video's title and privacy. An approval covers them. Null where the platform takes none.",
  }),
  platform: Schema.NullOr(PlatformSchema).annotateKey({
    description:
      "The channel's platform. Null once the channel was disconnected.",
  }),
  text: Schema.String.annotateKey({
    description: "The post's text on this channel, as it will go out.",
  }),
}).annotate({
  description: "A post on one of its channels, as the channel will receive it.",
  identifier: "ReviewedChannel",
});

export type ReviewedChannel = typeof ReviewedChannelSchema.Type;

export const PostReviewSchema = Schema.Struct({
  approvals: Schema.Array(ApprovalRequestSchema).annotateKey({
    description:
      "The approvals asked for the post and what was decided, newest first.",
  }),
  channels: Schema.Array(ReviewedChannelSchema).annotateKey({
    description: "The post as each of its channels will receive it now.",
  }),
  comments: Schema.Array(ReviewCommentSchema).annotateKey({
    description: "The post's comments, oldest first.",
  }),
  media: Schema.Array(ReviewedMediaSchema).annotateKey({
    description: "The files the post shows, in order.",
  }),
  poll: Schema.optionalKey(PollSchema).annotateKey({
    description:
      "The poll the post asks with its first part. An approval covers it. Left out on a post without one.",
  }),
}).annotate({
  description:
    "A post's review: its comments, oldest first, its approvals, newest first, and the post as each of its channels will receive it now, which is what the pending approval is for. Decide on what this answer shows, with the `id` and `subjectHash` of its pending approval.",
  identifier: "PostReview",
});

export type PostReview = typeof PostReviewSchema.Type;

export const ApprovalOutcomeSchema = Schema.Struct({
  approval: ApprovalRequestSchema.annotateKey({
    description: "The approval request, now `approved`.",
  }),
  late: Schema.Boolean.annotateKey({
    description:
      "Whether the approval came after the time asked for, by more than a minute. When true, nothing was published: the post is back to draft, still approved, for a member to give it a new time.",
  }),
}).annotate({
  description:
    "What approving a post did: the post is scheduled, or, when `late`, back to draft and still approved.",
  identifier: "ApprovalOutcome",
});

export type ApprovalOutcome = typeof ApprovalOutcomeSchema.Type;

/** The longest fingerprint a decision sends back. */
export const maxSubjectHashLength = 128;

/**
 * The approval a decision is about, as its reviewer was shown it: its `id`
 * and its `subjectHash`. A decision is for what was read: when the post
 * was asked again or says something else since, it answers ApprovalChanged.
 */
export const shownApprovalFields = {
  approvalId: Schema.String.annotate({ format: "uuid" })
    .check(Schema.isMaxLength(maxSubjectHashLength))
    .annotateKey({
      description:
        "The `id` of the pending approval, as the review you read gave it.",
    }),
  subjectHash: Schema.String.check(
    Schema.isMaxLength(maxSubjectHashLength)
  ).annotateKey({
    description: `The \`subjectHash\` of the pending approval, as the review you read gave it, ${String(maxSubjectHashLength)} characters at most. When the post was asked for again or changed since, nothing is decided (ApprovalChanged): read it again.`,
  }),
};

export const ApprovalDecisionSchema = Schema.Struct(
  shownApprovalFields
).annotate({
  description:
    "An approval of a post, naming the pending approval as its reviewer was shown it.",
  identifier: "ApprovalDecision",
});

export type ApprovalDecision = typeof ApprovalDecisionSchema.Type;

export const ChangesRequestSchema = Schema.Struct({
  ...shownApprovalFields,
  comment: CommentTextSchema.annotateKey({
    description: `What to change, kept as a comment on the post: plain text, 1 to ${String(maxCommentLength)} characters, without NUL characters.`,
  }),
}).annotate({
  description:
    "A request for changes to a post: what to change, kept as a comment on the post, and the approval it refuses, as its reviewer was shown it.",
  identifier: "ChangesRequest",
});

export type ChangesRequest = typeof ChangesRequestSchema.Type;

export const ChangesOutcomeSchema = Schema.Struct({
  approval: ApprovalRequestSchema.annotateKey({
    description: "The approval request, now `changesRequested`.",
  }),
  comment: ReviewCommentSchema.annotateKey({
    description: "The comment that says what to change.",
  }),
}).annotate({
  description:
    "What asking for changes did: the post is a draft again, with the comment.",
  identifier: "ChangesOutcome",
});

export type ChangesOutcome = typeof ChangesOutcomeSchema.Type;

export const ReviewLinkStatusSchema = Schema.Literals([
  "active",
  "expired",
  "revoked",
]).annotate({
  description:
    "Where a review link stands. `active`: it works. `expired`: its time ran out. `revoked`: a member ended it.",
  identifier: "ReviewLinkStatus",
});

export type ReviewLinkStatus = typeof ReviewLinkStatusSchema.Type;

export const ReviewLinkSchema = Schema.Struct({
  access: ReviewLinkAccessSchema.annotateKey({
    description: "What whoever opens the link may do.",
  }),
  createdAt: InstantSchema.annotateKey({
    description: "When the link was made, in UTC (ISO 8601).",
  }),
  createdBy: Schema.NullOr(
    Schema.String.annotate({ format: "uuid" })
  ).annotateKey({
    description:
      "The user id of the member who made the link. Null when an API key did.",
  }),
  expiresAt: InstantSchema.annotateKey({
    description: "When the link stops working, in UTC (ISO 8601).",
  }),
  id: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The review link's id.",
  }),
  postId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the post the link shows.",
  }),
  revokedAt: Schema.NullOr(InstantSchema).annotateKey({
    description:
      "When a member revoked the link, in UTC (ISO 8601). Null while it is not revoked.",
  }),
  status: ReviewLinkStatusSchema.annotateKey({
    description: "Where the link stands.",
  }),
}).annotate({
  description:
    "A link that shows one post to people without an account. Its address is given once, when it is made: Peal keeps only a hash of its token.",
  identifier: "ReviewLink",
});

export type ReviewLink = typeof ReviewLinkSchema.Type;

export const NewReviewLinkSchema = Schema.Struct({
  access: ReviewLinkAccessSchema.annotateKey({
    description:
      "What whoever opens the link may do. An API key or an OAuth client may not make a link that approves.",
  }),
  expiresInHours: Schema.optionalKey(
    Schema.Int.check(
      Schema.isBetween({ maximum: maxReviewLinkHours, minimum: 1 })
    )
  ).annotateKey({
    description: `How many hours the link works, from 1 to ${String(maxReviewLinkHours)} (${String(maxReviewLinkHours / 24)} days). ${String(defaultReviewLinkHours)} (${String(defaultReviewLinkHours / 24)} days) when left out.`,
  }),
}).annotate({
  description: "A review link to make.",
  identifier: "NewReviewLink",
});

export type NewReviewLink = typeof NewReviewLinkSchema.Type;

export const CreatedReviewLinkSchema = Schema.Struct({
  link: ReviewLinkSchema.annotateKey({ description: "The new link." }),
  token: Schema.String.annotateKey({
    description:
      "The link's secret, which its address ends with. Peal keeps only its hash, so it is never shown again.",
  }),
  url: Schema.String.annotate({ format: "uri" }).annotateKey({
    description:
      "The page in the web app that shows the post. Give it to whoever reviews the post.",
  }),
}).annotate({
  description:
    "A review link just made, with its address: give it to whoever reviews the post. It is not shown again.",
  identifier: "CreatedReviewLink",
});

export type CreatedReviewLink = typeof CreatedReviewLinkSchema.Type;

const post = {
  postId: Schema.String.annotate({
    description: "The id of the post.",
    format: "uuid",
  }),
};

const reviewDocs = docsLink("/guides/posts/review", "Review and approval");

/**
 * Reviews of a workspace's posts: its approval policy, the approvals that
 * wait, each post's comments and decisions, and the links that show a post
 * to people without an account.
 */
export class ReviewApi extends HttpApiGroup.make("approvals")
  .add(
    HttpApiEndpoint.get("settings", "/settings", {
      error: [Forbidden],
      headers: workspaceHeaders,

      success: ReviewSettingsSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Answers with the workspace's approval policy: which of its posts wait for an approval before they are scheduled. Needs post:read.",
        externalDocs: reviewDocs,
        summary: "Get the review settings",
      })
    ),
    HttpApiEndpoint.put("updateSettings", "/settings", {
      error: [Forbidden],
      headers: workspaceHeaders,

      payload: ReviewSettingsSchema,
      success: ReviewSettingsSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Chooses the workspace's approval policy. It applies to posts scheduled from then on: a post already scheduled stays scheduled, and one that waits still waits. Needs organization:update, and is refused to staff acting as a member.",
        externalDocs: reviewDocs,
        summary: "Update the review settings",
      })
    ),
    HttpApiEndpoint.get("list", "/", {
      error: [Forbidden],
      headers: workspaceHeaders,

      success: Schema.Array(ApprovalRequestSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists the approvals that wait in the workspace, oldest first, 100 at most. Needs post:read.",
        externalDocs: reviewDocs,
        summary: "List pending approvals",
      })
    ),
    HttpApiEndpoint.get("get", "/:postId", {
      error: [Forbidden, PostNotFound],
      headers: workspaceHeaders,
      params: post,
      success: PostReviewSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Answers with a post's review: its comments, oldest first, and the approvals asked for it and what was decided, newest first. Needs post:read.",
        externalDocs: reviewDocs,
        summary: "Get a post's review",
      })
    ),
    HttpApiEndpoint.post("comment", "/:postId/comments", {
      error: [Forbidden, PostNotFound, CommentInvalid],
      headers: workspaceHeaders,
      params: post,
      payload: NewCommentSchema,
      success: ReviewCommentSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Comments on a post, starts a thread about one of its channels or some words of its text there, or answers a thread. The text is kept as plain text, ${maxCommentLength} characters at most, without control characters. Those who follow the post are told. Needs post:create or post:approve, and is refused to staff acting as a member.`,
        externalDocs: reviewDocs,
        summary: "Comment on a post",
      })
    ),
    HttpApiEndpoint.patch("resolve", "/:postId/comments/:commentId", {
      error: [Forbidden, PostNotFound, CommentNotFound, CommentInvalid],
      headers: workspaceHeaders,
      params: {
        ...post,
        commentId: Schema.String.annotate({
          description: "The id of the comment that started the thread.",
          format: "uuid",
        }),
      },
      payload: Schema.Struct({
        resolved: Schema.Boolean.annotate({ examples: [true] }).annotateKey({
          description: "`true` resolves the thread, `false` reopens it.",
        }),
      }).annotate({
        description: "Whether the thread is resolved.",
        examples: [{ resolved: true }],
      }),
      success: ReviewCommentSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Resolves the thread a comment started, or reopens it. An answer is not resolved: its thread is (CommentInvalid, `parent`). Needs post:create or post:approve, and is refused to staff acting as a member.",
        externalDocs: reviewDocs,
        summary: "Resolve a thread",
      })
    ),
    HttpApiEndpoint.post("approve", "/:postId/approve", {
      error: [
        Forbidden,
        PostNotFound,
        ApprovalNotPending,
        ApprovalChanged,
        PlanLimitReached,
      ],
      headers: workspaceHeaders,
      params: post,
      payload: ApprovalDecisionSchema,
      success: ApprovalOutcomeSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Approves a post that waits for an approval, as the reviewer was shown it: send the `id` and the `subjectHash` of the approval that waits, as the post's review or the list of approvals gave them. When the post was asked again or says something else since, nothing is approved (ApprovalChanged): read it again. It is scheduled for the time it was asked for, and its job starts. Approved after that time (beyond a minute), nothing is published late: the post goes back to draft, still approved, and `late` is true; scheduling it again needs no new approval while it says the same. Recorded with who approved and when. In a workspace that holds more channels or members than its plan allows, which schedules nothing, nothing is approved (PlanLimitReached) and the post keeps waiting. Needs post:approve, and is refused to staff acting as a member.",
        externalDocs: reviewDocs,
        summary: "Approve a post",
      })
    ),
    HttpApiEndpoint.post("requestChanges", "/:postId/request-changes", {
      error: [
        Forbidden,
        PostNotFound,
        ApprovalNotPending,
        ApprovalChanged,
        CommentInvalid,
      ],
      headers: workspaceHeaders,
      params: post,
      payload: ChangesRequestSchema,
      success: ChangesOutcomeSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Sends a post that waits for an approval back to draft, with a comment that says what to change, and the `id` and `subjectHash` of the approval it refuses, as for approving. Its author and whoever asked are told. Needs post:approve, and is refused to staff acting as a member.",
        externalDocs: reviewDocs,
        summary: "Request changes to a post",
      })
    ),
    HttpApiEndpoint.get("listLinks", "/:postId/links", {
      error: [Forbidden, PostNotFound],
      headers: workspaceHeaders,
      params: post,
      success: Schema.Array(ReviewLinkSchema),
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Lists a post's review links, newest first, ended ones included. No token is shown: a link's address is told once, when it is made. Needs post:read.",
        externalDocs: reviewDocs,
        summary: "List a post's review links",
      })
    ),
    HttpApiEndpoint.post("createLink", "/:postId/links", {
      error: [Forbidden, PostNotFound, PostNotReviewable, TooManyReviewLinks],
      headers: workspaceHeaders,
      params: post,
      payload: NewReviewLinkSchema,
      success: CreatedReviewLinkSchema.pipe(HttpApiSchema.status(201)),
    }).annotateMerge(
      OpenApi.annotations({
        description: `Makes a link that shows a draft, a post that waits for an approval or a scheduled post to whoever holds it, without an account: the post as each channel will receive it, and nothing else of the workspace. It lets them view, comment, or approve, and works ${defaultReviewLinkHours / 24} days unless \`expiresInHours\` says otherwise (${maxReviewLinkHours / 24} days at most), until it is revoked, or the post is published, cancelled or deleted. A post has ${maxReviewLinksPerPost} working links at most. The answer holds the link's address, which is not shown again. Needs post:approve, and is refused to staff acting as a member. A link that lets its holders approve is made in the web app only: an API key or an OAuth client is refused one, as it would approve its own posts with it.`,
        externalDocs: reviewDocs,
        summary: "Create a review link",
      })
    ),
    HttpApiEndpoint.delete("revokeLink", "/links/:linkId", {
      error: [Forbidden, ReviewLinkNotFound],
      headers: workspaceHeaders,
      params: {
        linkId: Schema.String.annotate({
          description: "The id of the review link.",
          format: "uuid",
        }),
      },
      success: ReviewLinkSchema,
    }).annotateMerge(
      OpenApi.annotations({
        description:
          "Ends a review link at once: whoever opens it is told it was revoked. Needs post:approve, and is refused to staff acting as a member.",
        externalDocs: reviewDocs,
        summary: "Revoke a review link",
      })
    )
  )
  .middleware(WorkspaceAccess)
  .middleware(Authentication)
  .prefix("/api/v1/approvals") {}
