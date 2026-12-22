import * as Domain from "@alchemy.run/domain";
import { SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import { SocialPlatform } from "@peal/shared/Platforms";
import * as Schema from "effect/Schema";

export class ReconnectAlertFailed extends Schema.TaggedError<
  ReconnectAlertFailed,
  { readonly brand: unique symbol }
>()("ReconnectAlertFailed", { reason: Schema.String }) {}

/** Dispatches email and webhook `social_account.reconnect_required` alerts immediately. */
export class ReconnectAlerts extends Domain.ExternalSystem("ReconnectAlerts", {
  notifyReconnectRequired: {
    args: {
      eventId: Schema.optionalKey(Schema.String),
      expiresAt: Schema.NullOr(Schema.DateTimeUtc),
      platform: SocialPlatform,
      reason: Schema.String,
      socialAccountId: SocialAccountId,
      workspaceId: WorkspaceId,
    },
    error: ReconnectAlertFailed,
    success: { delivered: Schema.Boolean },
  },
}) {}
