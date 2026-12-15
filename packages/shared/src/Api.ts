import { HttpApi, HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api";
import * as Schema from "effect/Schema";
import { AdChangeKind, AdNetwork, AttributionWindow } from "./Ads.ts";
import {
  AdAccountId,
  AdChangeProposalId,
  MediaAssetId,
  PostId,
  ReviewBatchId,
  SocialAccountId,
  WorkspaceId,
} from "./Ids.ts";
import { SocialPlatform } from "./Platforms.ts";
import type { ApiScope } from "./Roles.ts";

// =============================================================================
// Public HTTP API Error & Payload Schemas (OpenAPI 3.1 contract)
// =============================================================================

export class ApiUnauthorizedError extends Schema.TaggedError<
  ApiUnauthorizedError,
  { readonly brand: unique symbol }
>()("ApiUnauthorizedError", {
  message: Schema.String,
}) {}

export class ApiForbiddenError extends Schema.TaggedError<
  ApiForbiddenError,
  { readonly brand: unique symbol }
>()("ApiForbiddenError", {
  message: Schema.String,
}) {}

export class ApiValidationError extends Schema.TaggedError<
  ApiValidationError,
  { readonly brand: unique symbol }
>()("ApiValidationError", {
  message: Schema.String,
}) {}

export class ApiNotFoundError extends Schema.TaggedError<
  ApiNotFoundError,
  { readonly brand: unique symbol }
>()("ApiNotFoundError", {
  message: Schema.String,
}) {}

export const HealthResponse = Schema.Struct({
  models: Schema.Array(Schema.String),
  ok: Schema.Literal(true),
  timestampMs: Schema.Finite,
});

export const PlatformSpecSummary = Schema.Struct({
  maxCharacters: Schema.Int,
  platform: SocialPlatform,
  supportsFirstComment: Schema.Boolean,
  supportsStories: Schema.Boolean,
  supportsThreads: Schema.Boolean,
});

export const PlatformsResponse = Schema.Struct({
  adsNetworks: Schema.Array(AdNetwork),
  platforms: Schema.Array(PlatformSpecSummary),
});

export const WorkspaceSummary = Schema.Struct({
  name: Schema.String,
  slug: Schema.String,
  timeZone: Schema.String,
  workspaceId: WorkspaceId,
});

export const ChannelSummary = Schema.Struct({
  displayName: Schema.String,
  handle: Schema.String,
  platform: SocialPlatform,
  socialAccountId: SocialAccountId,
  status: Schema.Literals(["active", "expiringSoon", "needsReconnect", "disconnected"]),
});

export const PresignMediaRequest = Schema.Struct({
  byteSize: Schema.Int.check(Schema.isGreaterThan(0)),
  filename: Schema.NonEmptyString,
  mimeType: Schema.NonEmptyString,
});

export const PresignMediaResponse = Schema.Struct({
  expiresInSeconds: Schema.Int,
  mediaAssetId: MediaAssetId,
  objectKey: Schema.String,
  publicUrl: Schema.String,
  uploadUrl: Schema.String,
  zeroRecompression: Schema.Literal(true),
});

export const MediaSummary = Schema.Struct({
  byteSize: Schema.Int,
  filename: Schema.String,
  mediaAssetId: MediaAssetId,
  mimeType: Schema.String,
  publicUrl: Schema.String,
  status: Schema.Literals(["uploading", "ready", "deleted"]),
});

export const ValidatePostRequest = Schema.Struct({
  platform: SocialPlatform,
  text: Schema.String,
});

export const ValidatePostResponse = Schema.Struct({
  characterCount: Schema.Int,
  linkCount: Schema.Int,
  maxCharacters: Schema.Int,
  valid: Schema.Boolean,
  warnings: Schema.Array(Schema.String),
});

export const CreatePostRequest = Schema.Struct({
  firstComment: Schema.optionalKey(Schema.String),
  mediaAssetIds: Schema.optionalKey(Schema.Array(MediaAssetId)),
  scheduledForIso: Schema.optionalKey(Schema.String),
  targetAccountIds: Schema.Array(SocialAccountId),
  text: Schema.NonEmptyString,
  threadParts: Schema.optionalKey(Schema.Array(Schema.String)),
});

export const UpdatePostRequest = Schema.Struct({
  firstComment: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.NonEmptyString),
  threadParts: Schema.optionalKey(Schema.Array(Schema.String)),
});

export const SchedulePostRequest = Schema.Struct({
  scheduledForIso: Schema.NonEmptyString,
});

export const PostSummary = Schema.Struct({
  liveVerification: Schema.Literals([
    "pending",
    "verifiedPublic",
    "restrictedOrPrivate",
    "unknown",
  ]),
  postId: PostId,
  scheduledForIso: Schema.NullOr(Schema.String),
  status: Schema.String,
  targetAccountIds: Schema.Array(SocialAccountId),
  text: Schema.String,
  workspaceId: WorkspaceId,
});

export const CreateReviewBatchRequest = Schema.Struct({
  postIds: Schema.Array(PostId),
  title: Schema.NonEmptyString,
});

export const ReviewBatchSummary = Schema.Struct({
  batchId: ReviewBatchId,
  postIds: Schema.Array(PostId),
  reviewUrl: Schema.String,
  status: Schema.Literals(["open", "completed", "revoked"]),
  title: Schema.String,
});

export const PostMetricSummary = Schema.Struct({
  clicks: Schema.Int,
  comments: Schema.Int,
  externalPostId: Schema.String,
  impressions: Schema.Int,
  likes: Schema.Int,
  platform: SocialPlatform,
  shares: Schema.Int,
  source: Schema.Literals(["native", "peal"]),
});

export const AdAccountSummary = Schema.Struct({
  adAccountId: AdAccountId,
  dailyBudgetCapCents: Schema.Int,
  defaultAttributionWindow: AttributionWindow,
  displayName: Schema.String,
  externalAccountId: Schema.String,
  monthlySpendCeilingCents: Schema.Int,
  network: AdNetwork,
  status: Schema.Literals(["connectedReadOnly", "writesApproved", "paused", "disconnected"]),
});

export const ApiAdPerformanceRow = Schema.Struct({
  attributionWindow: AttributionWindow,
  campaignName: Schema.String,
  clicks: Schema.Int,
  conversionAction: Schema.String,
  conversionValueUsdCents: Schema.Int,
  conversions: Schema.Finite,
  externalCampaignId: Schema.String,
  impressions: Schema.Int,
  network: AdNetwork,
  spendUsdCents: Schema.Int,
});

export const SearchTermRow = Schema.Struct({
  clicks: Schema.Int,
  conversions: Schema.Finite,
  costUsdCents: Schema.Int,
  impressions: Schema.Int,
  searchTerm: Schema.String,
});

export const ProposeAdChangeRequest = Schema.Struct({
  adAccountId: AdAccountId,
  currentValue: Schema.String,
  estimatedDailySpendDeltaCents: Schema.Int,
  field: Schema.NonEmptyString,
  kind: AdChangeKind,
  network: AdNetwork,
  proposedDailyBudgetCents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  proposedValue: Schema.String,
  rationale: Schema.NonEmptyString,
  targetRef: Schema.NonEmptyString,
});

export const ProposePostBoostRequest = Schema.Struct({
  adAccountId: AdAccountId,
  dailyBudgetCents: Schema.Int.check(Schema.isGreaterThan(0)),
  durationDays: Schema.Int.check(Schema.isBetween({ maximum: 30, minimum: 1 })),
  postId: PostId,
  rationale: Schema.NonEmptyString,
});

export const AdProposalSummary = Schema.Struct({
  adAccountId: AdAccountId,
  currentValue: Schema.String,
  field: Schema.String,
  kind: AdChangeKind,
  liveVerifiedValue: Schema.NullOr(Schema.String),
  network: AdNetwork,
  proposalId: AdChangeProposalId,
  proposedValue: Schema.String,
  rationale: Schema.String,
  status: Schema.Literals([
    "pendingApproval",
    "approved",
    "executing",
    "verified",
    "failed",
    "rejected",
    "rolledBack",
  ]),
  targetRef: Schema.String,
});

const workspaceParams = Schema.Struct({ workspaceId: WorkspaceId });

// =============================================================================
// Effect HttpApi Groups & Root `PealHttpApi`
// =============================================================================

export const SystemGroup = HttpApiGroup.make("system")
  .add(HttpApiEndpoint.get("getHealth", "/v1/health", { success: HealthResponse }))
  .add(HttpApiEndpoint.get("listPlatforms", "/v1/platforms", { success: PlatformsResponse }));

export const WorkspacesGroup = HttpApiGroup.make("workspaces")
  .add(
    HttpApiEndpoint.get("listWorkspaces", "/v1/workspaces", {
      error: [ApiUnauthorizedError],
      success: Schema.Struct({ workspaces: Schema.Array(WorkspaceSummary) }),
    }),
  )
  .add(
    HttpApiEndpoint.get("listChannels", "/v1/workspaces/:workspaceId/channels", {
      error: [ApiUnauthorizedError, ApiForbiddenError],
      params: workspaceParams,
      success: Schema.Struct({ channels: Schema.Array(ChannelSummary) }),
    }),
  );

export const MediaGroup = HttpApiGroup.make("media")
  .add(
    HttpApiEndpoint.post("presignMediaUpload", "/v1/workspaces/:workspaceId/media/presign", {
      error: [ApiUnauthorizedError, ApiForbiddenError, ApiValidationError],
      params: workspaceParams,
      payload: PresignMediaRequest,
      success: PresignMediaResponse,
    }),
  )
  .add(
    HttpApiEndpoint.get("listMedia", "/v1/workspaces/:workspaceId/media", {
      error: [ApiUnauthorizedError, ApiForbiddenError],
      params: workspaceParams,
      success: Schema.Struct({ media: Schema.Array(MediaSummary) }),
    }),
  );

export const PostsGroup = HttpApiGroup.make("posts")
  .add(
    HttpApiEndpoint.post("validatePost", "/v1/workspaces/:workspaceId/posts/validate", {
      error: [ApiUnauthorizedError, ApiForbiddenError],
      params: workspaceParams,
      payload: ValidatePostRequest,
      success: ValidatePostResponse,
    }),
  )
  .add(
    HttpApiEndpoint.post("createPost", "/v1/workspaces/:workspaceId/posts", {
      error: [ApiUnauthorizedError, ApiForbiddenError, ApiValidationError],
      params: workspaceParams,
      payload: CreatePostRequest,
      success: PostSummary,
    }),
  )
  .add(
    HttpApiEndpoint.get("listPosts", "/v1/workspaces/:workspaceId/posts", {
      error: [ApiUnauthorizedError, ApiForbiddenError],
      params: workspaceParams,
      success: Schema.Struct({ posts: Schema.Array(PostSummary) }),
    }),
  )
  .add(
    HttpApiEndpoint.get("getPost", "/v1/workspaces/:workspaceId/posts/:postId", {
      error: [ApiUnauthorizedError, ApiForbiddenError, ApiNotFoundError],
      params: Schema.Struct({ postId: PostId, workspaceId: WorkspaceId }),
      success: PostSummary,
    }),
  )
  .add(
    HttpApiEndpoint.patch("updatePost", "/v1/workspaces/:workspaceId/posts/:postId", {
      error: [ApiUnauthorizedError, ApiForbiddenError, ApiNotFoundError],
      params: Schema.Struct({ postId: PostId, workspaceId: WorkspaceId }),
      payload: UpdatePostRequest,
      success: PostSummary,
    }),
  )
  .add(
    HttpApiEndpoint.post("schedulePost", "/v1/workspaces/:workspaceId/posts/:postId/schedule", {
      error: [ApiUnauthorizedError, ApiForbiddenError, ApiNotFoundError],
      params: Schema.Struct({ postId: PostId, workspaceId: WorkspaceId }),
      payload: SchedulePostRequest,
      success: PostSummary,
    }),
  );

export const ReviewsGroup = HttpApiGroup.make("reviews")
  .add(
    HttpApiEndpoint.post("createReviewBatch", "/v1/workspaces/:workspaceId/reviews", {
      error: [ApiUnauthorizedError, ApiForbiddenError, ApiValidationError],
      params: workspaceParams,
      payload: CreateReviewBatchRequest,
      success: ReviewBatchSummary,
    }),
  )
  .add(
    HttpApiEndpoint.get("getReviewBatch", "/v1/workspaces/:workspaceId/reviews/:batchId", {
      error: [ApiUnauthorizedError, ApiForbiddenError, ApiNotFoundError],
      params: Schema.Struct({ batchId: ReviewBatchId, workspaceId: WorkspaceId }),
      success: ReviewBatchSummary,
    }),
  );

export const AnalyticsGroup = HttpApiGroup.make("analytics")
  .add(
    HttpApiEndpoint.get("listPostMetrics", "/v1/workspaces/:workspaceId/analytics/posts", {
      error: [ApiUnauthorizedError, ApiForbiddenError],
      params: workspaceParams,
      success: Schema.Struct({ metrics: Schema.Array(PostMetricSummary) }),
    }),
  )
  .add(
    HttpApiEndpoint.get("listTopPosts", "/v1/workspaces/:workspaceId/analytics/top-posts", {
      error: [ApiUnauthorizedError, ApiForbiddenError],
      params: workspaceParams,
      success: Schema.Struct({ posts: Schema.Array(PostMetricSummary) }),
    }),
  );

export const AdsGroup = HttpApiGroup.make("ads")
  .add(
    HttpApiEndpoint.get("listAdAccounts", "/v1/workspaces/:workspaceId/ads/accounts", {
      error: [ApiUnauthorizedError, ApiForbiddenError],
      params: workspaceParams,
      success: Schema.Struct({ accounts: Schema.Array(AdAccountSummary) }),
    }),
  )
  .add(
    HttpApiEndpoint.get("getAdPerformance", "/v1/workspaces/:workspaceId/ads/performance", {
      error: [ApiUnauthorizedError, ApiForbiddenError],
      params: workspaceParams,
      success: Schema.Struct({ campaigns: Schema.Array(ApiAdPerformanceRow) }),
    }),
  )
  .add(
    HttpApiEndpoint.get("listSearchTerms", "/v1/workspaces/:workspaceId/ads/search-terms", {
      error: [ApiUnauthorizedError, ApiForbiddenError],
      params: workspaceParams,
      success: Schema.Struct({ terms: Schema.Array(SearchTermRow) }),
    }),
  )
  .add(
    HttpApiEndpoint.post("proposeAdChange", "/v1/workspaces/:workspaceId/ads/proposals", {
      error: [ApiUnauthorizedError, ApiForbiddenError, ApiValidationError],
      params: workspaceParams,
      payload: ProposeAdChangeRequest,
      success: AdProposalSummary,
    }),
  )
  .add(
    HttpApiEndpoint.post("proposePostBoost", "/v1/workspaces/:workspaceId/ads/boost", {
      error: [ApiUnauthorizedError, ApiForbiddenError, ApiValidationError],
      params: workspaceParams,
      payload: ProposePostBoostRequest,
      success: AdProposalSummary,
    }),
  )
  .add(
    HttpApiEndpoint.get("getAdProposal", "/v1/workspaces/:workspaceId/ads/proposals/:proposalId", {
      error: [ApiUnauthorizedError, ApiForbiddenError, ApiNotFoundError],
      params: Schema.Struct({ proposalId: AdChangeProposalId, workspaceId: WorkspaceId }),
      success: AdProposalSummary,
    }),
  );

export const PealHttpApi = HttpApi.make("peal")
  .add(SystemGroup)
  .add(WorkspacesGroup)
  .add(MediaGroup)
  .add(PostsGroup)
  .add(ReviewsGroup)
  .add(AnalyticsGroup)
  .add(AdsGroup)
  .annotate(OpenApi.Title, "Peal V2 API")
  .annotate(OpenApi.Version, "2.0.0")
  .annotate(
    OpenApi.Description,
    "Open-source social media scheduling and Meta/Google Ads control plane API for teams and AI agents.",
  );

/** Builds the canonical OpenAPI 3.1.0 document straight from `PealHttpApi`. */
export const buildPealOpenApiDocument = (): OpenApi.OpenAPISpec => OpenApi.fromApi(PealHttpApi);

// =============================================================================
// Curated 24-Tool Remote MCP Catalog (18 Social + 6 Ads — single source of truth)
// =============================================================================

export interface PealMcpToolDescriptor {
  readonly category:
    | "discovery"
    | "media"
    | "authoring"
    | "publishing"
    | "approvals"
    | "analytics"
    | "ads";
  readonly description: string;
  readonly name: string;
  readonly requiredScope: ApiScope;
}

/**
 * Exact 24 curated Remote MCP tools (18 social + 6 Meta/Google Ads).
 * Intentionally excludes direct ad-spend approvals and destructive billing/account mutations (human-only).
 */
export const PEAL_MCP_TOOL_CATALOG = [
  // Discovery & Health (3)
  {
    category: "discovery",
    description: "List workspaces accessible to the authenticated token.",
    name: "list_workspaces",
    requiredScope: "workspace:read",
  },
  {
    category: "discovery",
    description: "List connected social channels with live OAuth token health status.",
    name: "list_channels",
    requiredScope: "workspace:read",
  },
  {
    category: "discovery",
    description:
      "Return exact character limits, media specs, and options for all 8 social networks.",
    name: "get_platform_specs",
    requiredScope: "workspace:read",
  },
  // Media (2)
  {
    category: "media",
    description:
      "Create a zero-recompression S3/R2 direct presigned upload URL for an image, video, or PDF.",
    name: "create_media_upload",
    requiredScope: "workspace:write",
  },
  {
    category: "media",
    description: "List uploaded media assets in the workspace.",
    name: "list_media",
    requiredScope: "workspace:read",
  },
  // Authoring & Queue (6)
  {
    category: "authoring",
    description:
      "Create a draft social post with optional thread parts, media, and first comment (never publishes directly).",
    name: "create_post",
    requiredScope: "workspace:write",
  },
  {
    category: "authoring",
    description: "Update a draft or in-review post's copy, threads, or first comment.",
    name: "update_post",
    requiredScope: "workspace:write",
  },
  {
    category: "authoring",
    description: "Fetch a single post and its target states by ID.",
    name: "get_post",
    requiredScope: "workspace:read",
  },
  {
    category: "authoring",
    description: "List posts in a workspace filtered by status or date window.",
    name: "list_posts",
    requiredScope: "workspace:read",
  },
  {
    category: "authoring",
    description:
      "Validate copy length, X link-post cost surcharge ($0.20), and platform constraints before drafting.",
    name: "validate_post",
    requiredScope: "workspace:read",
  },
  {
    category: "authoring",
    description: "List upcoming open queue time slots for a workspace.",
    name: "list_queue_slots",
    requiredScope: "workspace:read",
  },
  // Publishing & Verification (2)
  {
    category: "publishing",
    description: "Schedule an approved post for publishing (requires workspace:publish scope).",
    name: "schedule_post",
    requiredScope: "workspace:publish",
  },
  {
    category: "publishing",
    description:
      "Inspect post delivery receipts, retry state, and 5-minute live public visibility verification.",
    name: "get_delivery_status",
    requiredScope: "workspace:read",
  },
  // Approvals (3)
  {
    category: "approvals",
    description: "Submit a draft post for human team or client approval.",
    name: "submit_for_review",
    requiredScope: "workspace:write",
  },
  {
    category: "approvals",
    description:
      "Create a zero-login mobile-first weekly review link (/review/:token) for a batch of posts.",
    name: "create_review_batch_link",
    requiredScope: "workspace:write",
  },
  {
    category: "approvals",
    description: "Check approval decisions and reviewer comments on a review batch.",
    name: "get_review_status",
    requiredScope: "workspace:read",
  },
  // Organic Analytics (2)
  {
    category: "analytics",
    description:
      "Read organic post metrics (both Peal-published and Day-1 native posts, strictly separate from paid ads).",
    name: "get_post_metrics",
    requiredScope: "workspace:read",
  },
  {
    category: "analytics",
    description: "List top-performing organic posts by impressions, likes, or engagement.",
    name: "list_top_posts",
    requiredScope: "workspace:read",
  },
  // Meta & Google Ads (6)
  {
    category: "ads",
    description:
      "List connected Meta Ads and Google Ads accounts with read-only status and hard USD spend ceilings.",
    name: "list_ad_accounts",
    requiredScope: "ads:read",
  },
  {
    category: "ads",
    description:
      "Read paid Meta/Google campaign metrics with explicit attributionWindow and conversionAction metadata.",
    name: "get_ad_performance",
    requiredScope: "ads:read",
  },
  {
    category: "ads",
    description:
      "List Google Ads search terms to identify wasted ad spend and negative-keyword candidates.",
    name: "list_search_terms",
    requiredScope: "ads:read",
  },
  {
    category: "ads",
    description:
      "Propose a Meta or Google Ads change onto the human-owner Change Sheet (never approves or spends directly).",
    name: "propose_ad_change",
    requiredScope: "ads:propose",
  },
  {
    category: "ads",
    description:
      "Propose a 1-click Meta Boost for a published IG/FB post onto the human-owner Change Sheet within spend caps.",
    name: "propose_post_boost",
    requiredScope: "ads:propose",
  },
  {
    category: "ads",
    description:
      "Inspect a Change Sheet proposal's approval state, live post-write verification, or rollback status.",
    name: "get_ad_change_status",
    requiredScope: "ads:read",
  },
] as const satisfies readonly PealMcpToolDescriptor[];

export type PealMcpToolName = (typeof PEAL_MCP_TOOL_CATALOG)[number]["name"];
