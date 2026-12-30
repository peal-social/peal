import * as Schema from "effect/Schema";
import { AdChangeKind, AdChangeStatus, AdNetwork } from "./Ads.ts";
import {
  AdAccountId,
  AdChangeProposalId,
  MediaAssetId,
  PostId,
  PostTargetId,
  ProfileId,
  ReviewBatchId,
  SocialAccountId,
  WebhookEndpointId,
  WorkspaceId,
} from "./Ids.ts";
import { SocialPlatform } from "./Platforms.ts";

// Standard Webhooks (HMAC-SHA256) public payload contract for Peal.
// Carries IDs, states, codes, instants, and permalinks only—never post body text or secrets.

const instant = Schema.DateTimeUtcFromString;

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

/** Maximum target warnings persisted on a post outcome and emitted in webhooks. */
export const maxTargetWarnings = 10;

/** Maximum length of a single target warning, in UTF-16 code units. */
export const maxTargetWarningLength = 500;

/** Maximum length of a target failure reason persisted in domain views, in UTF-16 code units. */
export const maxTargetFailureReasonLength = 2000;

export const FinishedWebhookTarget = Schema.Struct({
  ...WebhookTarget.fields,
  failureReason: Schema.NullOr(Schema.String),
  liveVerification: LiveVerificationState,
  permalink: Schema.NullOr(Schema.String),
  status: Schema.Literals(["published", "failed", "unconfirmed", "cancelled"]),
  warnings: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type FinishedWebhookTarget = typeof FinishedWebhookTarget.Type;

const socialAccountFields = {
  platform: SocialPlatform,
  socialAccountId: SocialAccountId,
};

const event = <Type extends string, Fields extends Schema.Struct.Fields>(
  type: Type,
  data: Fields,
) => Schema.Struct({ data: Schema.Struct(data), type: Schema.Literal(type) });

const profileScopeFields = {
  externalProfileId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  organizationId: Schema.optionalKey(WorkspaceId),
  profileId: Schema.optionalKey(Schema.NullOr(ProfileId)),
};

export const Subscribable = [
  event("post.scheduled", {
    postId: PostId,
  }),
  event("post.published", {
    postId: PostId,
  }),
  event("post.failed", {
    postId: PostId,
  }),
  event("post.unconfirmed", {
    postId: PostId,
  }),
  event("post.partial", {
    ...profileScopeFields,
    failedCount: Schema.Int,
    finishedAt: instant,
    postId: PostId,
    publishedCount: Schema.Int,
    round: Schema.Int,
    targets: Schema.Array(FinishedWebhookTarget),
  }),
  event("post.finished", {
    finishedAt: instant,
    outcome: Schema.String,
    postId: PostId,
    round: Schema.Int,
    targets: Schema.Array(FinishedWebhookTarget),
  }),
  event("review.batch_created", {
    expiresAt: instant,
    postIds: Schema.Array(PostId),
    reviewBatchId: ReviewBatchId,
  }),
  event("review.decision_recorded", {
    decidedAt: instant,
    decision: Schema.Literals(["approved", "changesRequested"]),
    postId: PostId,
    reviewBatchId: ReviewBatchId,
    revision: Schema.optionalKey(
      Schema.Int.annotate({
        description:
          "The revision of the post that was answered. If the post's revision is now higher, the post changed since.",
      }),
    ),
  }),
  event("social_account.connected", {
    ...socialAccountFields,
    reconnected: Schema.Boolean,
  }),
  event("social_account.disconnected", socialAccountFields),
  event("social_account.reconnect_required", {
    ...socialAccountFields,
    expiresAt: Schema.NullOr(instant),
  }),
  event("connection.connected", {
    ...profileScopeFields,
    ...socialAccountFields,
    reconnected: Schema.Boolean,
  }),
  event("connection.revoked", {
    ...profileScopeFields,
    ...socialAccountFields,
  }),
  event("connection.reauth_required", {
    ...profileScopeFields,
    ...socialAccountFields,
    expiresAt: Schema.NullOr(instant),
  }),
  event("media.ready", {
    contentType: Schema.String,
    mediaId: MediaAssetId,
  }),
  event("ad_change.proposed", {
    adAccountId: AdAccountId,
    kind: AdChangeKind,
    network: AdNetwork,
    proposalId: AdChangeProposalId,
  }),
  event("ad_change.updated", {
    adAccountId: AdAccountId,
    network: AdNetwork,
    proposalId: AdChangeProposalId,
    status: AdChangeStatus,
    updatedAt: instant,
  }),
  event("ad_change.approved", {
    adAccountId: AdAccountId,
    network: AdNetwork,
    proposalId: AdChangeProposalId,
    updatedAt: instant,
  }),
  event("ad_change.verified", {
    adAccountId: AdAccountId,
    network: AdNetwork,
    proposalId: AdChangeProposalId,
    updatedAt: instant,
  }),
  event("ad_change.failed", {
    adAccountId: AdAccountId,
    network: AdNetwork,
    proposalId: AdChangeProposalId,
    reason: Schema.optionalKey(Schema.String),
    updatedAt: instant,
  }),
  event("ad_change.rejected", {
    adAccountId: AdAccountId,
    network: AdNetwork,
    proposalId: AdChangeProposalId,
    updatedAt: instant,
  }),
  event("ad_change.rolled_back", {
    adAccountId: AdAccountId,
    network: AdNetwork,
    proposalId: AdChangeProposalId,
    updatedAt: instant,
  }),
  event("analytics.synced", {
    ...profileScopeFields,
    backfillJobId: Schema.optionalKey(Schema.NullOr(Schema.String)),
    deltaCursor: Schema.optionalKey(Schema.String),
    kind: Schema.Literals(["organicPost", "adCampaign"]),
    scope: Schema.optionalKey(Schema.Literals(["organic", "paid"])),
    syncedAt: instant,
    window: Schema.optionalKey(
      Schema.Struct({
        since: Schema.NonEmptyString,
        until: Schema.NonEmptyString,
      }),
    ),
  }),
] as const;

export const TestWebhookEvent = event("webhook.test", {
  endpointId: WebhookEndpointId,
});

export const ToldWebhookEvent = Schema.Union([...Subscribable]);
export type ToldWebhookEvent = typeof ToldWebhookEvent.Type;

export const WebhookPayload = Schema.Union([...Subscribable, TestWebhookEvent]);
export type WebhookPayload = typeof WebhookPayload.Type;

export const SubscribableEventType = Schema.Literals([
  "post.scheduled",
  "post.published",
  "post.failed",
  "post.unconfirmed",
  "post.partial",
  "post.finished",
  "review.batch_created",
  "review.decision_recorded",
  "social_account.connected",
  "social_account.disconnected",
  "social_account.reconnect_required",
  "connection.connected",
  "connection.revoked",
  "connection.reauth_required",
  "media.ready",
  "ad_change.proposed",
  "ad_change.updated",
  "ad_change.approved",
  "ad_change.verified",
  "ad_change.failed",
  "ad_change.rejected",
  "ad_change.rolled_back",
  "analytics.synced",
]);
export type SubscribableEventType = typeof SubscribableEventType.Type;

export const WebhookEventType = Schema.Literals([
  ...SubscribableEventType.literals,
  "webhook.test",
]);
export type WebhookEventType = typeof WebhookEventType.Type;

/** Wraps a webhook event payload into its signed Standard Webhooks delivery envelope. */
export const deliveryOf = <Type extends string, Fields extends Schema.Struct.Fields>(
  payload: Schema.Struct<{
    readonly data: Schema.Struct<Fields>;
    readonly type: Schema.Literal<Type>;
  }>,
) =>
  Schema.Struct({
    data: Schema.Struct({
      workspaceId: WorkspaceId,
      ...payload.fields.data.fields,
    }),
    event_id: Schema.NonEmptyString,
    timestamp: Schema.Int,
    type: payload.fields.type,
  });

export const WebhookDeliveries = [
  deliveryOf(Subscribable[0]),
  deliveryOf(Subscribable[1]),
  deliveryOf(Subscribable[2]),
  deliveryOf(Subscribable[3]),
  deliveryOf(Subscribable[4]),
  deliveryOf(Subscribable[5]),
  deliveryOf(Subscribable[6]),
  deliveryOf(Subscribable[7]),
  deliveryOf(Subscribable[8]),
  deliveryOf(Subscribable[9]),
  deliveryOf(Subscribable[10]),
  deliveryOf(Subscribable[11]),
  deliveryOf(Subscribable[12]),
  deliveryOf(Subscribable[13]),
  deliveryOf(Subscribable[14]),
  deliveryOf(Subscribable[15]),
  deliveryOf(Subscribable[16]),
  deliveryOf(Subscribable[17]),
  deliveryOf(Subscribable[18]),
  deliveryOf(Subscribable[19]),
  deliveryOf(Subscribable[20]),
  deliveryOf(Subscribable[21]),
  deliveryOf(Subscribable[22]),
  deliveryOf(TestWebhookEvent),
] as const;

export const WebhookDeliveryBody = Schema.Union(WebhookDeliveries);
export type WebhookDeliveryBody = typeof WebhookDeliveryBody.Type;
