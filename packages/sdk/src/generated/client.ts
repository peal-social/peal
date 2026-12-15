// Auto-generated from @peal/shared OpenAPI 3.1 contract via scripts/generate-sdk.ts.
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
    super(`Peal API request failed with HTTP ${String(status)}: ${body}`);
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
  const baseUrl = options.baseUrl.replace(/\/+$/u, "");
  const fetchImpl: PealFetch = options.fetch ?? ((url, init) => globalThis.fetch(url, init));

  const request = async <T>(
    method: "GET" | "POST" | "PATCH",
    routePath: string,
    payload?: RequestBodyPayload
  ): Promise<T> => {
    const headers = new Headers();
    headers.set("accept", "application/json");

    if (options.apiKey !== undefined && options.apiKey.length > 0) {
      headers.set("authorization", `Bearer ${options.apiKey}`);
    }

    const init: RequestInit = { headers, method };

    if (payload !== undefined) {
      headers.set("content-type", "application/json");
      init.body = JSON.stringify(payload);
    }

    const response = await fetchImpl(`${baseUrl}${routePath}`, init);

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
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/ads/performance`
        ),
      getProposal: async (workspaceId, proposalId) =>
        await request(
          "GET",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/ads/proposals/${encodeURIComponent(proposalId)}`
        ),
      listAccounts: async (workspaceId) =>
        await request(
          "GET",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/ads/accounts`
        ),
      listSearchTerms: async (workspaceId) =>
        await request(
          "GET",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/ads/search-terms`
        ),
      proposeChange: async (workspaceId, input) =>
        await request(
          "POST",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/ads/proposals`,
          input
        ),
      proposePostBoost: async (workspaceId, input) =>
        await request(
          "POST",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/ads/boost`,
          input
        ),
    },
    analytics: {
      listPostMetrics: async (workspaceId) =>
        await request(
          "GET",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/analytics/posts`
        ),
      listTopPosts: async (workspaceId) =>
        await request(
          "GET",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/analytics/top-posts`
        ),
    },
    media: {
      list: async (workspaceId) =>
        await request(
          "GET",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/media`
        ),
      presignUpload: async (workspaceId, input) =>
        await request(
          "POST",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/media/presign`,
          input
        ),
    },
    posts: {
      create: async (workspaceId, input) =>
        await request(
          "POST",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/posts`,
          input
        ),
      get: async (workspaceId, postId) =>
        await request(
          "GET",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/posts/${encodeURIComponent(postId)}`
        ),
      list: async (workspaceId) =>
        await request(
          "GET",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/posts`
        ),
      schedule: async (workspaceId, postId, input) =>
        await request(
          "POST",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/posts/${encodeURIComponent(postId)}/schedule`,
          input
        ),
      update: async (workspaceId, postId, input) =>
        await request(
          "PATCH",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/posts/${encodeURIComponent(postId)}`,
          input
        ),
      validate: async (workspaceId, input) =>
        await request(
          "POST",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/posts/validate`,
          input
        ),
    },
    reviews: {
      createBatch: async (workspaceId, input) =>
        await request(
          "POST",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/reviews`,
          input
        ),
      getBatch: async (workspaceId, batchId) =>
        await request(
          "GET",
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/reviews/${encodeURIComponent(batchId)}`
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
          `/v1/workspaces/${encodeURIComponent(workspaceId)}/channels`
        ),
    },
  };
};
