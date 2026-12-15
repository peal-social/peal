import * as Domain from "@alchemy.run/domain";
import { PostId, WorkspaceId } from "@peal/shared/Ids";
import * as Schema from "effect/Schema";

export class PublishDispatchFailed extends Schema.TaggedError<
  PublishDispatchFailed,
  { readonly brand: unique symbol }
>()("PublishDispatchFailed", { reason: Schema.String }) {}

/** External dispatcher for scheduled publishing, live verification checks, and Standard Webhooks. */
export class PublishDispatcher extends Domain.ExternalSystem("PublishDispatcher", {
  emitWebhook: {
    args: {
      eventType: Schema.NonEmptyString,
      postId: PostId,
      workspaceId: WorkspaceId,
    },
    error: PublishDispatchFailed,
    success: { queued: Schema.Boolean },
  },
  enqueueLiveVerification: {
    args: {
      postId: PostId,
      targetId: Schema.NonEmptyString,
      workspaceId: WorkspaceId,
    },
    error: PublishDispatchFailed,
    success: { queued: Schema.Boolean },
  },
}) {}
