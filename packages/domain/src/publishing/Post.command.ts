import * as Domain from "@alchemy.run/domain";
import { MediaAssetId, PostId, PostTargetId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { SocialPlatform } from "@peal/shared/Platforms";
import { TargetOptionsSchema } from "@peal/shared/TargetOptions";
import { TimeZone } from "@peal/shared/TimeZone";
import { FinishedWebhookTarget, LiveVerificationState } from "@peal/shared/WebhookEvents";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";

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

/** The post changed after the caller read the content it is approving. */
export class PostContentChanged extends Domain.Rejection(
  "PostContentChanged",
  { currentRevision: PostRevision, reason: Schema.String },
  { httpApiStatus: 409 },
) {}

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
    parts: Schema.Array(PostPart),
    postId: PostId,
    targets: Schema.Array(PostTargetSpec),
    title: Schema.optionalKey(PostTitle),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, PostAlreadyExists, EmptyPostParts, EmptyPostTargets],
  reply: { postId: PostId },
}) {}

export class UpdatePost extends Domain.Command("UpdatePost", {
  events: [PostUpdated],
  input: {
    parts: Schema.Array(PostPart),
    postId: PostId,
    targets: Schema.Array(PostTargetSpec),
    title: Schema.optionalKey(PostTitle),
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, PostNotFound, PostNotEditable, EmptyPostParts, EmptyPostTargets],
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

export class ReviewPost extends Domain.Command("ReviewPost", {
  events: [PostReviewed],
  input: {
    comment: Schema.NullOr(Schema.String),
    decision: Schema.Literals(["approved", "changesRequested"]),
    postId: PostId,
    reviewerName: Schema.NonEmptyString,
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
  rejects: [Forbidden, HumanSessionRequired, PostNotFound, PostCannotSchedule, PostContentChanged],
}) {}

export class StartPostPublishing extends Domain.Command("StartPostPublishing", {
  events: [PostPublishingStarted],
  input: {
    postId: PostId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, PostNotFound, PostCannotSchedule],
}) {}

export class RecordTargetOutcome extends Domain.Command("RecordTargetOutcome", {
  events: [TargetOutcomeRecorded],
  input: {
    failureReason: Schema.NullOr(Schema.String),
    liveVerification: LiveVerificationState,
    permalink: Schema.NullOr(Schema.String),
    platformPostId: Schema.NullOr(Schema.String),
    postId: PostId,
    status: TargetOutcomeStatus,
    targetId: PostTargetId,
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
