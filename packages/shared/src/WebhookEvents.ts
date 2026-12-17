import * as Schema from "effect/Schema";
import { PostTargetId, SocialAccountId } from "./Ids.ts";
import { SocialPlatform } from "./Platforms.ts";

// Standard Webhooks (HMAC-SHA256) shared event & target schemas for Peal V2.
// Wire delivery envelopes carry `{ event_id, timestamp, type, data }` with IDs, states,
// codes, instants, and permalinks only—never post body text or secrets.

export const WebhookTarget = Schema.Struct({
  platform: Schema.NullOr(SocialPlatform),
  socialAccountId: SocialAccountId,
  targetId: PostTargetId,
});

export const LiveVerificationState = Schema.Literals([
  "pending",
  "verifiedPublic",
  "restrictedOrPrivate",
  "unknown",
]);
export type LiveVerificationState = typeof LiveVerificationState.Type;

export const SubscribableEventType = Schema.Literals([
  "post.scheduled",
  "post.published",
  "post.failed",
  "post.unconfirmed",
  "post.finished",
  "review.batch_created",
  "review.decision_recorded",
  "social_account.connected",
  "social_account.disconnected",
  "social_account.reconnect_required",
  "media.ready",
  "ad_change.proposed",
  "ad_change.updated",
  "analytics.synced",
]);
export type SubscribableEventType = typeof SubscribableEventType.Type;
