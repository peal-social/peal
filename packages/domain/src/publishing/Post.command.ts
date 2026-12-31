import * as Domain from "@alchemy.run/domain";
import { MediaAssetId, PostId, PostTargetId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { SocialPlatform, maxPlatformPostIdLength } from "@peal/shared/Platforms";
import {
  maxAltTextLength,
  maxMediaPerPost,
  maxPostParts,
  maxPostTargets,
  maxPostTextLength,
} from "@peal/shared/PostText";
import { TargetOptionsSchema } from "@peal/shared/TargetOptions";
import { TimeZone } from "@peal/shared/TimeZone";
import {
  FinishedWebhookTarget,
  LiveVerificationState,
  maxTargetWarningLength,
  maxTargetWarnings,
} from "@peal/shared/WebhookEvents";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";
import { StoredMedia } from "./StoredMedia.middleware.ts";

// Posts saved before a limit existed must still load, so the limits are on the commands only
// (`PostPartsInput`, `PostTargetsInput`), and events and state keep these open schemas.
export const PostPart = Schema.Struct({
  altTextByMediaId: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  mediaIds: Schema.Array(MediaAssetId),
  text: Schema.String,
});
export type PostPart = typeof PostPart.Type;

/** Longest internal post title, in UTF-16 code units. */
export const maxPostTitleLength = 200;

export const PostTitle = Schema.String.check(Schema.isMaxLength(maxPostTitleLength)).annotate({
  description:
    "Internal title shown in Peal and on client review links. Never published to a platform. Omit on update to keep the current title; send an empty string to clear it.",
});

export const PostRevision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
  description:
    "Revision of the post's content: `0` when created, one more after each update. Read it from `WorkspacePosts` and send back the one you reviewed.",
});

/** `PostRevision` in stored state: posts stored before revisions existed are at revision 0. */
export const StoredPostRevision = PostRevision.annotate({
  description:
    "Revision of the post's content: `0` when created, one more after each update. Peal always sends it. Send it back when you approve the post.",
}).pipe(Schema.withDecodingDefaultKey(Effect.succeed(0)));

export const PostTargetSpec = Schema.Struct({
  firstComment: Schema.optionalKey(Schema.String),
  options: Schema.optionalKey(TargetOptionsSchema),
  overrideParts: Schema.optionalKey(Schema.Array(PostPart)),
  platform: SocialPlatform,
  socialAccountId: SocialAccountId,
  targetId: PostTargetId,
});
export type PostTargetSpec = typeof PostTargetSpec.Type;

const PostTextInput = Schema.String.check(Schema.isMaxLength(maxPostTextLength));

const BoundedPart = Schema.Struct({
  altTextByMediaId: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.String.check(Schema.isMaxLength(maxAltTextLength))).check(
      Schema.isMaxProperties(maxMediaPerPost),
    ),
  ),
  mediaIds: Schema.Array(MediaAssetId).check(Schema.isMaxLength(maxMediaPerPost)),
  text: PostTextInput,
});

const isBoundedPart = Schema.is(BoundedPart);

const isBoundedTarget = Schema.is(
  Schema.Struct({
    firstComment: Schema.optionalKey(PostTextInput),
    overrideParts: Schema.optionalKey(
      Schema.Array(BoundedPart).check(Schema.isMaxLength(maxPostParts)),
    ),
  }),
);

// The limits on optional fields and nested lists are one check on the whole part or target, so that
// each field keeps the schema it has in the event. `Prove` tries every shape of a field whose own
// schema differs from the event's, and `CreatePost` would have too many.
const PostPartsInput = Schema.Array(
  Schema.Struct({ ...PostPart.fields, text: PostTextInput }).check(
    Schema.makeFilter(isBoundedPart, {
      expected: `a part with at most ${String(maxMediaPerPost)} files and ${String(maxAltTextLength)} characters of alt text for each`,
    }),
  ),
)
  .annotate({
    description: `At most ${String(maxPostParts)} parts. Each has at most ${String(maxMediaPerPost)} files, with at most ${String(maxAltTextLength)} characters of alt text for each file.`,
  })
  .check(Schema.isMaxLength(maxPostParts));

const PostTargetsInput = Schema.Array(
  PostTargetSpec.check(
    Schema.makeFilter(isBoundedTarget, {
      expected: "a target whose first comment and parts are within the limits of a post",
    }),
  ),
)
  .annotate({
    description: `At most ${String(maxPostTargets)} accounts. The \`overrideParts\` of an account have the same limits as \`parts\`, and its \`firstComment\` has at most ${String(maxPostTextLength)} characters.`,
  })
  .check(Schema.isMaxLength(maxPostTargets));

export const TargetOutcomeStatus = Schema.Literals([
  "pending",
  "published",
  "failed",
  "unconfirmed",
  "cancelled",
]);
export type TargetOutcomeStatus = typeof TargetOutcomeStatus.Type;

export const PostStatus = Schema.Literals([
  "draft",
  "inReview",
  "approved",
  "scheduled",
  "publishing",
  "published",
  "partialFailure",
  "failed",
  "unconfirmed",
  "cancelled",
]);
export type PostStatus = typeof PostStatus.Type;

export class PostAlreadyExists extends Domain.Rejection("PostAlreadyExists") {}
export class PostNotFound extends Domain.Rejection("PostNotFound") {}
export class EmptyPostTargets extends Domain.Rejection("EmptyPostTargets") {}
export class EmptyPostParts extends Domain.Rejection("EmptyPostParts") {}
export class PostNotEditable extends Domain.Rejection("PostNotEditable") {}
export class PostCannotSchedule extends Domain.Rejection("PostCannotSchedule") {}
export class TargetNotFound extends Domain.Rejection("TargetNotFound") {}

/** Target is not in a failed state that permits single-target retry. */
export class TargetNotRetryable extends Domain.Rejection(
  "TargetNotRetryable",
  { currentStatus: TargetOutcomeStatus, targetId: PostTargetId },
  { httpApiStatus: 409 },
) {}

export const PostValidationIssue = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
  partIndex: Schema.Int,
  platform: SocialPlatform,
  targetId: PostTargetId,
});
export type PostValidationIssue = typeof PostValidationIssue.Type;

/** One or more targets failed pre-flight platform text, media, or follow-up validation. */
export class PostValidationFailed extends Domain.Rejection(
  "PostValidationFailed",
  {
    issues: Schema.Array(PostValidationIssue),
    reason: Schema.String,
  },
  { httpApiStatus: 422 },
) {}

/** The post changed after the caller read the content it is approving. */
export class PostContentChanged extends Domain.Rejection(
  "PostContentChanged",
  { currentRevision: PostRevision, reason: Schema.String },
  { httpApiStatus: 409 },
) {}

/** The workspace's drafts and scheduled posts take up all the room there is for them. */
export class WorkspacePostsFull extends Domain.Rejection(
  "WorkspacePostsFull",
  { reason: Schema.String },
  { httpApiStatus: 409 },
) {}

/** The post asks for something Peal can't send to that network, so it would go out without it. */
export class PostOptionNotSent extends Domain.Rejection("PostOptionNotSent", {
  option: Schema.String,
  platform: SocialPlatform,
  reason: Schema.String,
  targetId: PostTargetId,
}) {}

export class PostCreated extends Domain.Event("PostCreated", {
  idempotencyKey: Schema.NonEmptyString,
  parts: Schema.Array(PostPart),
  postId: PostId,
  targets: Schema.Array(PostTargetSpec),
  title: Schema.optionalKey(PostTitle),
  workspaceId: WorkspaceId,
}) {}

export class PostUpdated extends Domain.Event("PostUpdated", {
  parts: Schema.Array(PostPart),
  postId: PostId,
  revision: Schema.optionalKey(PostRevision),
  targets: Schema.Array(PostTargetSpec),
  title: Schema.optionalKey(PostTitle),
  workspaceId: WorkspaceId,
}) {}

export class PostSubmittedForReview extends Domain.Event("PostSubmittedForReview", {
  postId: PostId,
  workspaceId: WorkspaceId,
}) {}

export class PostReviewed extends Domain.Event("PostReviewed", {
  comment: Schema.NullOr(Schema.String),
  decision: Schema.Literals(["approved", "changesRequested"]),
  postId: PostId,
  reviewerName: Schema.NonEmptyString,
  revision: Schema.optionalKey(PostRevision),
  workspaceId: WorkspaceId,
}) {}

export class PostScheduled extends Domain.Event("PostScheduled", {
  approvedByHuman: Schema.optionalKey(Schema.Boolean),
  postId: PostId,
  scheduledAt: Schema.DateTimeUtc,
  timeZone: TimeZone,
  workspaceId: WorkspaceId,
}) {}

export class PostPublishingStarted extends Domain.Event("PostPublishingStarted", {
  postId: PostId,
  round: Schema.Int,
  workspaceId: WorkspaceId,
}) {}

export class TargetRetried extends Domain.Event("TargetRetried", {
  postId: PostId,
  round: Schema.Int,
  targetId: PostTargetId,
  workspaceId: WorkspaceId,
}) {}

export class TargetOutcomeRecorded extends Domain.Event("TargetOutcomeRecorded", {
  failureReason: Schema.NullOr(Schema.String),
  liveVerification: LiveVerificationState,
  nextPostStatus: PostStatus,
  permalink: Schema.NullOr(Schema.String),
  platform: Schema.optionalKey(SocialPlatform),
  platformPostId: Schema.NullOr(Schema.String),
  postId: PostId,
  round: Schema.optionalKey(Schema.Int),
  settledTargets: Schema.optionalKey(Schema.Array(FinishedWebhookTarget)),
  socialAccountId: Schema.optionalKey(SocialAccountId),
  status: TargetOutcomeStatus,
  targetId: PostTargetId,
  warnings: Schema.optionalKey(Schema.Array(Schema.String)),
  workspaceId: WorkspaceId,
}) {}

export class TargetLiveVerified extends Domain.Event("TargetLiveVerified", {
  liveVerification: LiveVerificationState,
  postId: PostId,
  targetId: PostTargetId,
  workspaceId: WorkspaceId,
}) {}

export class PostCancelled extends Domain.Event("PostCancelled", {
  postId: PostId,
  workspaceId: WorkspaceId,
}) {}

export class CreatePost extends Domain.Command("CreatePost", {
  events: [PostCreated],
  input: {
    idempotencyKey: Schema.NonEmptyString,
    parts: PostPartsInput,
    postId: PostId,
    targets: PostTargetsInput,
    title: Schema.optionalKey(PostTitle),
    workspaceId: WorkspaceId,
  },
  middleware: [Session, StoredMedia],
  rejects: [
    Forbidden,
    PostAlreadyExists,
    EmptyPostParts,
    EmptyPostTargets,
    PostOptionNotSent,
    WorkspacePostsFull,
  ],
  reply: { postId: PostId },
}) {}

export class UpdatePost extends Domain.Command("UpdatePost", {
  events: [PostUpdated],
  input: {
    parts: PostPartsInput,
    postId: PostId,
    targets: PostTargetsInput,
    title: Schema.optionalKey(PostTitle),
    workspaceId: WorkspaceId,
  },
  middleware: [Session, StoredMedia],
  rejects: [
    Forbidden,
    PostNotFound,
    PostNotEditable,
    EmptyPostParts,
    EmptyPostTargets,
    PostOptionNotSent,
    WorkspacePostsFull,
  ],
  reply: { revision: PostRevision },
}) {}

export class SubmitPostForReview extends Domain.Command("SubmitPostForReview", {
  events: [PostSubmittedForReview],
  input: {
    postId: PostId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, PostNotFound, PostNotEditable],
}) {}

/** Longest reviewer name, in UTF-16 code units. It has room for an email address. */
export const maxReviewerNameLength = 320;

/** Longest comment on a review decision, in UTF-16 code units. */
export const maxReviewCommentLength = 5000;

export const ReviewerNameInput = Schema.NonEmptyString.check(
  Schema.isMaxLength(maxReviewerNameLength),
);

export const ReviewCommentInput = Schema.String.check(Schema.isMaxLength(maxReviewCommentLength));

export class ReviewPost extends Domain.Command("ReviewPost", {
  events: [PostReviewed],
  input: {
    comment: Schema.NullOr(ReviewCommentInput),
    decision: Schema.Literals(["approved", "changesRequested"]),
    postId: PostId,
    reviewerName: ReviewerNameInput,
    revision: PostRevision,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, PostNotFound, PostNotEditable, PostContentChanged],
}) {}

export class SchedulePost extends Domain.Command("SchedulePost", {
  events: [PostScheduled],
  input: {
    postId: PostId,
    revision: Schema.optionalKey(PostRevision),
    scheduledAt: Schema.DateTimeUtc,
    timeZone: TimeZone,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [
    Forbidden,
    HumanSessionRequired,
    PostNotFound,
    PostCannotSchedule,
    PostContentChanged,
    PostValidationFailed,
  ],
}) {}

export class RetryTarget extends Domain.Command("RetryTarget", {
  events: [TargetRetried],
  input: {
    postId: PostId,
    targetId: PostTargetId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, PostNotFound, TargetNotFound, TargetNotRetryable],
}) {}

export class StartPostPublishing extends Domain.Command("StartPostPublishing", {
  events: [PostPublishingStarted],
  input: {
    postId: PostId,
    /** The post as Peal's own worker read it. Refused when it has changed since. */
    read: Schema.optionalKey(
      Schema.Struct({
        revision: PostRevision,
        scheduledAt: Schema.NullOr(Schema.DateTimeUtc),
      }),
    ),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, PostNotFound, PostCannotSchedule, PostContentChanged],
}) {}

/** Some posts live on servers anyone can run, and every outcome stays in the post's history. */
const PlatformPostRefInput = Schema.String.check(Schema.isMaxLength(maxPlatformPostIdLength));

const TargetWarningsInput = Schema.Array(
  Schema.NonEmptyString.check(Schema.isMaxLength(maxTargetWarningLength)),
).check(Schema.isMaxLength(maxTargetWarnings));

export class RecordTargetOutcome extends Domain.Command("RecordTargetOutcome", {
  events: [TargetOutcomeRecorded],
  input: {
    failureReason: Schema.NullOr(Schema.String),
    liveVerification: LiveVerificationState,
    permalink: Schema.NullOr(PlatformPostRefInput),
    platformPostId: Schema.NullOr(PlatformPostRefInput),
    postId: PostId,
    status: TargetOutcomeStatus,
    targetId: PostTargetId,
    warnings: Schema.optionalKey(TargetWarningsInput),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, PostNotFound, TargetNotFound],
}) {}

export class RecordTargetLiveVerification extends Domain.Command("RecordTargetLiveVerification", {
  events: [TargetLiveVerified],
  input: {
    liveVerification: LiveVerificationState,
    postId: PostId,
    targetId: PostTargetId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, PostNotFound, TargetNotFound],
}) {}

export class CancelPost extends Domain.Command("CancelPost", {
  events: [PostCancelled],
  input: {
    postId: PostId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, PostNotFound],
}) {}
