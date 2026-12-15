// Auto-generated from @peal/shared OpenAPI 3.1 contract via scripts/generate-sdk.ts.
// Do not edit by hand; regenerate with `bun scripts/generate-sdk.ts`.

export type SocialPlatform =
  | "linkedin"
  | "x"
  | "instagram"
  | "facebook"
  | "tiktok"
  | "youtube"
  | "threads"
  | "bluesky";

export type AdNetwork = "meta" | "google";

export type AttributionWindow =
  | "1d_view_7d_click"
  | "7d_click"
  | "28d_click"
  | "30d_click"
  | "custom";

export type AdChangeKind =
  | "pauseCampaign"
  | "resumeCampaign"
  | "updateBudget"
  | "createPausedCampaign"
  | "boostOrganicPost"
  | "addNegativeKeyword";

export interface HealthResponse {
  readonly models: readonly string[];
  readonly ok: true;
  readonly timestampMs: number;
}

export interface PlatformSpecSummary {
  readonly maxCharacters: number;
  readonly platform: SocialPlatform;
  readonly supportsFirstComment: boolean;
  readonly supportsStories: boolean;
  readonly supportsThreads: boolean;
}

export interface PlatformsResponse {
  readonly adsNetworks: readonly AdNetwork[];
  readonly platforms: readonly PlatformSpecSummary[];
}

export interface WorkspaceSummary {
  readonly name: string;
  readonly slug: string;
  readonly timeZone: string;
  readonly workspaceId: string;
}

export interface ChannelSummary {
  readonly displayName: string;
  readonly handle: string;
  readonly platform: SocialPlatform;
  readonly socialAccountId: string;
  readonly status: "active" | "expiringSoon" | "needsReconnect" | "disconnected";
}

export interface PresignMediaRequest {
  readonly byteSize: number;
  readonly filename: string;
  readonly mimeType: string;
}

export interface PresignMediaResponse {
  readonly expiresInSeconds: number;
  readonly mediaAssetId: string;
  readonly objectKey: string;
  readonly publicUrl: string;
  readonly uploadUrl: string;
  readonly zeroRecompression: true;
}

export interface MediaSummary {
  readonly byteSize: number;
  readonly filename: string;
  readonly mediaAssetId: string;
  readonly mimeType: string;
  readonly publicUrl: string;
  readonly status: "uploading" | "ready" | "deleted";
}

export interface ValidatePostRequest {
  readonly platform: SocialPlatform;
  readonly text: string;
}

export interface ValidatePostResponse {
  readonly characterCount: number;
  readonly linkCount: number;
  readonly maxCharacters: number;
  readonly valid: boolean;
  readonly warnings: readonly string[];
}

export interface CreatePostRequest {
  readonly firstComment?: string;
  readonly mediaAssetIds?: readonly string[];
  readonly scheduledForIso?: string;
  readonly targetAccountIds: readonly string[];
  readonly text: string;
  readonly threadParts?: readonly string[];
}

export interface UpdatePostRequest {
  readonly firstComment?: string;
  readonly text?: string;
  readonly threadParts?: readonly string[];
}

export interface SchedulePostRequest {
  readonly scheduledForIso: string;
}

export interface PostSummary {
  readonly liveVerification: "pending" | "verifiedPublic" | "restrictedOrPrivate" | "unknown";
  readonly postId: string;
  readonly scheduledForIso: string | null;
  readonly status: string;
  readonly targetAccountIds: readonly string[];
  readonly text: string;
  readonly workspaceId: string;
}

export interface CreateReviewBatchRequest {
  readonly postIds: readonly string[];
  readonly title: string;
}

export interface ReviewBatchSummary {
  readonly batchId: string;
  readonly postIds: readonly string[];
  readonly reviewUrl: string;
  readonly status: "open" | "completed" | "revoked";
  readonly title: string;
}

export interface PostMetricSummary {
  readonly clicks: number;
  readonly comments: number;
  readonly externalPostId: string;
  readonly impressions: number;
  readonly likes: number;
  readonly platform: SocialPlatform;
  readonly shares: number;
  readonly source: "native" | "peal";
}

export interface AdAccountSummary {
  readonly adAccountId: string;
  readonly dailyBudgetCapCents: number;
  readonly defaultAttributionWindow: AttributionWindow;
  readonly displayName: string;
  readonly externalAccountId: string;
  readonly monthlySpendCeilingCents: number;
  readonly network: AdNetwork;
  readonly status: "connectedReadOnly" | "writesApproved" | "paused" | "disconnected";
}

export interface AdPerformanceRow {
  readonly attributionWindow: AttributionWindow;
  readonly campaignName: string;
  readonly clicks: number;
  readonly conversionAction: string;
  readonly conversionValueUsdCents: number;
  readonly conversions: number;
  readonly externalCampaignId: string;
  readonly impressions: number;
  readonly network: AdNetwork;
  readonly spendUsdCents: number;
}

export interface SearchTermRow {
  readonly clicks: number;
  readonly conversions: number;
  readonly costUsdCents: number;
  readonly impressions: number;
  readonly searchTerm: string;
}

export interface ProposeAdChangeRequest {
  readonly adAccountId: string;
  readonly currentValue: string;
  readonly estimatedDailySpendDeltaCents: number;
  readonly field: string;
  readonly kind: AdChangeKind;
  readonly network: AdNetwork;
  readonly proposedDailyBudgetCents: number;
  readonly proposedValue: string;
  readonly rationale: string;
  readonly targetRef: string;
}

export interface ProposePostBoostRequest {
  readonly adAccountId: string;
  readonly dailyBudgetCents: number;
  readonly durationDays: number;
  readonly postId: string;
  readonly rationale: string;
}

export interface AdProposalSummary {
  readonly adAccountId: string;
  readonly currentValue: string;
  readonly field: string;
  readonly kind: AdChangeKind;
  readonly liveVerifiedValue: string | null;
  readonly network: AdNetwork;
  readonly proposalId: string;
  readonly proposedValue: string;
  readonly rationale: string;
  readonly status:
    | "pendingApproval"
    | "approved"
    | "executing"
    | "verified"
    | "failed"
    | "rejected"
    | "rolledBack";
  readonly targetRef: string;
}
