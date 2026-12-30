import * as Domain from "@alchemy.run/domain";
import { PostId, PostTargetId, SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { SocialPlatform } from "@peal/shared/Platforms";
import { ToldWebhookEvent } from "@peal/shared/WebhookEvents";
import * as Schema from "effect/Schema";

export class PublishDispatchFailed extends Schema.TaggedError<
  PublishDispatchFailed,
  { readonly brand: unique symbol }
>()("PublishDispatchFailed", { reason: Schema.String }) {}

/** External dispatcher for scheduled publishing, live verification checks, and Standard Webhooks. */
export class PublishDispatcher extends Domain.ExternalSystem("PublishDispatcher", {
  cancelScheduledPublish: {
    args: {
      postId: PostId,
      workspaceId: WorkspaceId,
    },
    error: PublishDispatchFailed,
    success: { cancelled: Schema.Boolean },
  },
  emitWebhook: {
    args: {
      eventIdentity: Schema.optionalKey(Schema.NonEmptyString),
      eventType: Schema.NonEmptyString,
      postId: PostId,
      workspaceId: WorkspaceId,
    },
    error: PublishDispatchFailed,
    success: { queued: Schema.Boolean },
  },
  emitWorkspaceEvent: {
    args: {
      event: ToldWebhookEvent,
      eventIdentity: Schema.NonEmptyString,
      occurredAt: Schema.DateTimeUtc,
      subjectId: Schema.NonEmptyString,
      workspaceId: WorkspaceId,
    },
    error: PublishDispatchFailed,
    success: { queued: Schema.Boolean },
  },
  enqueueLiveVerification: {
    args: {
      externalPostId: Schema.optionalKey(Schema.NullOr(Schema.String)),
      platform: Schema.optionalKey(SocialPlatform),
      postId: PostId,
      socialAccountId: Schema.optionalKey(SocialAccountId),
      targetId: Schema.NonEmptyString,
      workspaceId: WorkspaceId,
    },
    error: PublishDispatchFailed,
    success: { queued: Schema.Boolean },
  },
  /** `eventIdentity` tells a new schedule from one that is delivered again. */
  enqueueScheduledPublish: {
    args: {
      eventIdentity: Schema.optionalKey(Schema.NonEmptyString),
      postId: PostId,
      retryTargetIds: Schema.optionalKey(Schema.Array(PostTargetId)),
      round: Schema.optionalKey(Schema.Int),
      scheduledAt: Schema.DateTimeUtc,
      workspaceId: WorkspaceId,
    },
    error: PublishDispatchFailed,
    success: { queued: Schema.Boolean },
  },
}) {}
