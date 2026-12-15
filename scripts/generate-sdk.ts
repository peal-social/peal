import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { buildPealOpenApiDocument } from "../packages/shared/src/Api.ts";

const rootDir = path.resolve(import.meta.dirname, "..");
const sdkDir = path.resolve(rootDir, "packages/sdk");
const generatedDir = path.resolve(sdkDir, "src/generated");

mkdirSync(generatedDir, { recursive: true });

const openApiDoc = buildPealOpenApiDocument();
const openApiJson = `${JSON.stringify(openApiDoc, null, 2)}\n`;

const typesTs = `// Auto-generated from @peal/shared OpenAPI 3.1 contract via scripts/generate-sdk.ts.
// Do not edit by hand; regenerate with \`bun scripts/generate-sdk.ts\`.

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
`;

const clientTs = `// Auto-generated from @peal/shared OpenAPI 3.1 contract via scripts/generate-sdk.ts.
// Zero runtime dependencies. Do not edit by hand.

import type {
  AdAccountSummary,
  AdPerformanceRow,
  AdProposalSummary,
  ChannelSummary,
  CreatePostRequest,
  CreateReviewBatchRequest,
  HealthResponse,
  MediaSummary,
  PlatformsResponse,
  PostMetricSummary,
  PostSummary,
  PresignMediaRequest,
  PresignMediaResponse,
  ProposeAdChangeRequest,
  ProposePostBoostRequest,
  ReviewBatchSummary,
  SchedulePostRequest,
  SearchTermRow,
  UpdatePostRequest,
  ValidatePostRequest,
  ValidatePostResponse,
  WorkspaceSummary,
} from "./types.ts";

export type PealFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface PealClientOptions {
  readonly apiKey?: string;
  readonly baseUrl: string;
  readonly fetch?: PealFetch;
}

export class PealApiError extends Error {
  readonly body: string;
  readonly status: number;

  constructor(status: number, body: string) {
    super(\`Peal API request failed with HTTP \${String(status)}: \${body}\`);
    this.name = "PealApiError";
    this.status = status;
    this.body = body;
  }
}

export interface PealClient {
  readonly ads: {
    readonly getPerformance: (
      workspaceId: string
    ) => Promise<{ readonly campaigns: readonly AdPerformanceRow[] }>;
    readonly getProposal: (
      workspaceId: string,
      proposalId: string
    ) => Promise<AdProposalSummary>;
    readonly listAccounts: (
      workspaceId: string
    ) => Promise<{ readonly accounts: readonly AdAccountSummary[] }>;
    readonly listSearchTerms: (
      workspaceId: string
    ) => Promise<{ readonly terms: readonly SearchTermRow[] }>;
    readonly proposeChange: (
      workspaceId: string,
      input: ProposeAdChangeRequest
    ) => Promise<AdProposalSummary>;
    readonly proposePostBoost: (
      workspaceId: string,
      input: ProposePostBoostRequest
    ) => Promise<AdProposalSummary>;
  };
  readonly analytics: {
    readonly listPostMetrics: (
      workspaceId: string
    ) => Promise<{ readonly metrics: readonly PostMetricSummary[] }>;
    readonly listTopPosts: (
      workspaceId: string
    ) => Promise<{ readonly posts: readonly PostMetricSummary[] }>;
  };
  readonly media: {
    readonly list: (
      workspaceId: string
    ) => Promise<{ readonly media: readonly MediaSummary[] }>;
    readonly presignUpload: (
      workspaceId: string,
      input: PresignMediaRequest
    ) => Promise<PresignMediaResponse>;
  };
  readonly posts: {
    readonly create: (
      workspaceId: string,
      input: CreatePostRequest
    ) => Promise<PostSummary>;
    readonly get: (
      workspaceId: string,
      postId: string
    ) => Promise<PostSummary>;
    readonly list: (
      workspaceId: string
    ) => Promise<{ readonly posts: readonly PostSummary[] }>;
    readonly schedule: (
      workspaceId: string,
      postId: string,
      input: SchedulePostRequest
    ) => Promise<PostSummary>;
    readonly update: (
      workspaceId: string,
      postId: string,
      input: UpdatePostRequest
    ) => Promise<PostSummary>;
    readonly validate: (
      workspaceId: string,
      input: ValidatePostRequest
    ) => Promise<ValidatePostResponse>;
  };
  readonly reviews: {
    readonly createBatch: (
      workspaceId: string,
      input: CreateReviewBatchRequest
    ) => Promise<ReviewBatchSummary>;
    readonly getBatch: (
      workspaceId: string,
      batchId: string
    ) => Promise<ReviewBatchSummary>;
  };
  readonly system: {
    readonly getHealth: () => Promise<HealthResponse>;
    readonly listPlatforms: () => Promise<PlatformsResponse>;
  };
  readonly workspaces: {
    readonly list: () => Promise<{ readonly workspaces: readonly WorkspaceSummary[] }>;
    readonly listChannels: (
      workspaceId: string
    ) => Promise<{ readonly channels: readonly ChannelSummary[] }>;
  };
}

type RequestBodyPayload =
  | CreatePostRequest
  | CreateReviewBatchRequest
  | PresignMediaRequest
  | ProposeAdChangeRequest
  | ProposePostBoostRequest
  | SchedulePostRequest
  | UpdatePostRequest
  | ValidatePostRequest;

export const createPealClient = (options: PealClientOptions): PealClient => {
  const baseUrl = options.baseUrl.replace(/\\/+$/u, "");
  const fetchImpl: PealFetch = options.fetch ?? ((url, init) => globalThis.fetch(url, init));

  const request = async <T>(
    method: "GET" | "POST" | "PATCH",
    routePath: string,
    payload?: RequestBodyPayload
  ): Promise<T> => {
    const headers = new Headers();
    headers.set("accept", "application/json");

    if (options.apiKey !== undefined && options.apiKey.length > 0) {
      headers.set("authorization", \`Bearer \${options.apiKey}\`);
    }

    const init: RequestInit = { headers, method };

    if (payload !== undefined) {
      headers.set("content-type", "application/json");
      init.body = JSON.stringify(payload);
    }

    const response = await fetchImpl(\`\${baseUrl}\${routePath}\`, init);

    if (response.ok) {
      return (await response.json()) as T;
    }

    const errorText = await response.text();

    throw new PealApiError(response.status, errorText);
  };

  return {
    ads: {
      getPerformance: async (workspaceId) =>
        await request(
          "GET",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/ads/performance\`
        ),
      getProposal: async (workspaceId, proposalId) =>
        await request(
          "GET",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/ads/proposals/\${encodeURIComponent(proposalId)}\`
        ),
      listAccounts: async (workspaceId) =>
        await request(
          "GET",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/ads/accounts\`
        ),
      listSearchTerms: async (workspaceId) =>
        await request(
          "GET",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/ads/search-terms\`
        ),
      proposeChange: async (workspaceId, input) =>
        await request(
          "POST",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/ads/proposals\`,
          input
        ),
      proposePostBoost: async (workspaceId, input) =>
        await request(
          "POST",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/ads/boost\`,
          input
        ),
    },
    analytics: {
      listPostMetrics: async (workspaceId) =>
        await request(
          "GET",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/analytics/posts\`
        ),
      listTopPosts: async (workspaceId) =>
        await request(
          "GET",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/analytics/top-posts\`
        ),
    },
    media: {
      list: async (workspaceId) =>
        await request(
          "GET",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/media\`
        ),
      presignUpload: async (workspaceId, input) =>
        await request(
          "POST",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/media/presign\`,
          input
        ),
    },
    posts: {
      create: async (workspaceId, input) =>
        await request(
          "POST",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/posts\`,
          input
        ),
      get: async (workspaceId, postId) =>
        await request(
          "GET",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/posts/\${encodeURIComponent(postId)}\`
        ),
      list: async (workspaceId) =>
        await request(
          "GET",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/posts\`
        ),
      schedule: async (workspaceId, postId, input) =>
        await request(
          "POST",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/posts/\${encodeURIComponent(postId)}/schedule\`,
          input
        ),
      update: async (workspaceId, postId, input) =>
        await request(
          "PATCH",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/posts/\${encodeURIComponent(postId)}\`,
          input
        ),
      validate: async (workspaceId, input) =>
        await request(
          "POST",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/posts/validate\`,
          input
        ),
    },
    reviews: {
      createBatch: async (workspaceId, input) =>
        await request(
          "POST",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/reviews\`,
          input
        ),
      getBatch: async (workspaceId, batchId) =>
        await request(
          "GET",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/reviews/\${encodeURIComponent(batchId)}\`
        ),
    },
    system: {
      getHealth: async () => await request("GET", "/v1/health"),
      listPlatforms: async () => await request("GET", "/v1/platforms"),
    },
    workspaces: {
      list: async () => await request("GET", "/v1/workspaces"),
      listChannels: async (workspaceId) =>
        await request(
          "GET",
          \`/v1/workspaces/\${encodeURIComponent(workspaceId)}/channels\`
        ),
    },
  };
};
`;

const indexTs = `// Auto-generated from @peal/shared OpenAPI 3.1 contract via scripts/generate-sdk.ts.

export { PealApiError, createPealClient } from "./generated/client.ts";

export type { PealClient, PealClientOptions, PealFetch } from "./generated/client.ts";

export type {
  AdAccountSummary,
  AdChangeKind,
  AdNetwork,
  AdPerformanceRow,
  AdProposalSummary,
  AttributionWindow,
  ChannelSummary,
  CreatePostRequest,
  CreateReviewBatchRequest,
  HealthResponse,
  MediaSummary,
  PlatformsResponse,
  PlatformSpecSummary,
  PostMetricSummary,
  PostSummary,
  PresignMediaRequest,
  PresignMediaResponse,
  ProposeAdChangeRequest,
  ProposePostBoostRequest,
  ReviewBatchSummary,
  SchedulePostRequest,
  SearchTermRow,
  SocialPlatform,
  UpdatePostRequest,
  ValidatePostRequest,
  ValidatePostResponse,
  WorkspaceSummary,
} from "./generated/types.ts";
`;

writeFileSync(path.resolve(sdkDir, "openapi.json"), openApiJson, "utf-8");

writeFileSync(path.resolve(generatedDir, "types.ts"), typesTs, "utf-8");

writeFileSync(path.resolve(generatedDir, "client.ts"), clientTs, "utf-8");

writeFileSync(path.resolve(sdkDir, "src/index.ts"), indexTs, "utf-8");

process.stdout.write(
  "Generated packages/sdk/openapi.json and TypeScript SDK files.\n"
);
