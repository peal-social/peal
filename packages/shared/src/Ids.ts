import * as Schema from "effect/Schema";

/**
 * Safe opaque identifier pattern: starts with an alphanumeric character and contains only
 * ASCII letters, digits, underscores, and hyphens (max 128 chars). Disallows `/`, `\`, `.`,
 * `:`, whitespace, and control characters so branded IDs can never cause S3/path traversal
 * or delimiter injection in composite keys and HMAC tokens.
 */
export const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

const IdText = Schema.NonEmptyString.check(
  Schema.isMaxLength(128),
  Schema.isPattern(SAFE_ID_PATTERN, {
    description: "Opaque identifier using only ASCII letters, digits, underscores, and hyphens",
  }),
);

/** A workspace's unique identifier. Branded so domain models treat it as opaque. */
export const WorkspaceId = IdText.pipe(Schema.brand("WorkspaceId"));
export type WorkspaceId = typeof WorkspaceId.Type;

/** A multi-tenant customer profile's unique identifier within an organization/workspace. */
export const ProfileId = IdText.pipe(Schema.brand("ProfileId"));
export type ProfileId = typeof ProfileId.Type;

/** An API-minted white-label `/connect/:token` OAuth session's unique identifier. */
export const ConnectSessionId = IdText.pipe(Schema.brand("ConnectSessionId"));
export type ConnectSessionId = typeof ConnectSessionId.Type;

/** A user's unique identifier. */
export const UserId = IdText.pipe(Schema.brand("UserId"));
export type UserId = typeof UserId.Type;

/** A scoped API or MCP key's unique identifier. */
export const ApiKeyId = IdText.pipe(Schema.brand("ApiKeyId"));
export type ApiKeyId = typeof ApiKeyId.Type;

/** A connected social account's unique identifier. */
export const SocialAccountId = IdText.pipe(Schema.brand("SocialAccountId"));
export type SocialAccountId = typeof SocialAccountId.Type;

/** A zero-password client OAuth connect link's unique identifier. */
export const ConnectLinkId = IdText.pipe(Schema.brand("ConnectLinkId"));
export type ConnectLinkId = typeof ConnectLinkId.Type;

/** An uploaded media asset's unique identifier. */
export const MediaAssetId = IdText.pipe(Schema.brand("MediaAssetId"));
export type MediaAssetId = typeof MediaAssetId.Type;

/** A post's unique identifier. */
export const PostId = IdText.pipe(Schema.brand("PostId"));
export type PostId = typeof PostId.Type;

/** A per-connection delivery target on a post. */
export const PostTargetId = IdText.pipe(Schema.brand("PostTargetId"));
export type PostTargetId = typeof PostTargetId.Type;

/** A zero-login weekly/campaign external review batch identifier. */
export const ReviewBatchId = IdText.pipe(Schema.brand("ReviewBatchId"));
export type ReviewBatchId = typeof ReviewBatchId.Type;

/** A webhook endpoint's unique identifier. */
export const WebhookEndpointId = IdText.pipe(Schema.brand("WebhookEndpointId"));
export type WebhookEndpointId = typeof WebhookEndpointId.Type;

/** A connected Meta or Google ad account's unique identifier. */
export const AdAccountId = IdText.pipe(Schema.brand("AdAccountId"));
export type AdAccountId = typeof AdAccountId.Type;

/** A synced ad campaign's unique identifier. */
export const AdCampaignId = IdText.pipe(Schema.brand("AdCampaignId"));
export type AdCampaignId = typeof AdCampaignId.Type;

/** A synced ad set / ad group / line item's unique identifier. */
export const AdSetId = IdText.pipe(Schema.brand("AdSetId"));
export type AdSetId = typeof AdSetId.Type;

/** A synced individual ad / promoted creative's unique identifier. */
export const AdId = IdText.pipe(Schema.brand("AdId"));
export type AdId = typeof AdId.Type;

/** A human-approved ad Change Sheet proposal's unique identifier. */
export const AdChangeProposalId = IdText.pipe(Schema.brand("AdChangeProposalId"));
export type AdChangeProposalId = typeof AdChangeProposalId.Type;
