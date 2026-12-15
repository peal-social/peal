import type { Actor } from "@peal/domain";
import {
  AccessApi,
  AccountsApi,
  AdsApi,
  AnalyticsApi,
  CreatePost,
  CreateReviewBatch,
  ProposeAdChange,
  PublishingApi,
  ReviewsApi,
  SchedulePost,
  SubmitPostForReview,
  UpdatePost,
} from "@peal/domain";
import { PEAL_MCP_TOOL_CATALOG } from "@peal/shared/Api";
import type { PealMcpToolDescriptor, PealMcpToolName } from "@peal/shared/Api";
import {
  AdAccountId,
  AdChangeProposalId,
  MediaAssetId,
  PostId,
  PostTargetId,
  ReviewBatchId,
  SocialAccountId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { SocialPlatform, allSocialPlatforms } from "@peal/shared/Platforms";
import { measureText, platformRules, xLinksIn } from "@peal/shared/PostText";
import type { ApiScope } from "@peal/shared/Roles";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AuthService } from "../auth/AuthService.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { MediaStorage } from "../media/MediaStorage.ts";

// =============================================================================
// JSON-RPC 2.0 MCP Request / Response Contracts (Streamable HTTP + OAuth 2.1)
// =============================================================================

export const McpToolCallParams = Schema.Struct({
  arguments: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Union([
        Schema.String,
        Schema.Finite,
        Schema.Boolean,
        Schema.Null,
        Schema.Array(Schema.String),
      ]),
    ),
  ),
  name: Schema.NonEmptyString,
});

export const McpJsonRpcRequest = Schema.Struct({
  id: Schema.optionalKey(Schema.Union([Schema.String, Schema.Int, Schema.Null])),
  jsonrpc: Schema.Literal("2.0"),
  method: Schema.NonEmptyString,
  params: Schema.optionalKey(McpToolCallParams),
});
export type McpJsonRpcRequest = typeof McpJsonRpcRequest.Type;

export interface McpJsonRpcResponse {
  readonly error?: {
    readonly code: number;
    readonly message: string;
  };
  readonly id: string | number | null;
  readonly jsonrpc: "2.0";
  readonly result?: {
    readonly capabilities?: { readonly tools: { readonly listChanged: false } };
    readonly content?: readonly { readonly text: string; readonly type: "text" }[];
    readonly isError?: boolean;
    readonly protocolVersion?: string;
    readonly serverInfo?: { readonly name: string; readonly version: string };
    readonly tools?: readonly {
      readonly description: string;
      readonly inputSchema: {
        readonly properties: Readonly<Record<string, { readonly type: string }>>;
        readonly type: "object";
      };
      readonly name: string;
    }[];
  };
}

export interface OAuthProtectedResourceMetadata {
  readonly authorization_servers: readonly string[];
  readonly bearer_methods_supported: readonly ["header"];
  readonly resource: string;
  readonly scopes_supported: readonly ApiScope[];
}

/** RFC 9728 OAuth 2.1 Protected Resource Metadata served at `/.well-known/oauth-protected-resource`. */
export const buildOAuthProtectedResourceMetadata = (
  apiUrl: string,
): OAuthProtectedResourceMetadata => {
  const base = apiUrl.replace(/\/+$/u, "");

  return {
    authorization_servers: [base],
    bearer_methods_supported: ["header"],
    resource: `${base}/api/mcp`,
    scopes_supported: [
      "workspace:read",
      "workspace:write",
      "workspace:publish",
      "ads:read",
      "ads:propose",
    ],
  };
};

interface CatalogLookupEntry extends PealMcpToolDescriptor {
  readonly name: PealMcpToolName;
}

const mcpToolMap = new Map<string, CatalogLookupEntry>(
  PEAL_MCP_TOOL_CATALOG.map((tool) => [tool.name, tool]),
);

const hasRequiredScope = (actor: Actor, requiredScope: ApiScope): boolean => {
  if (actor._tag === "System") {
    return true;
  }

  if (actor._tag !== "Member") {
    return false;
  }

  if (actor.via._tag === "Session") {
    return true;
  }

  return actor.via.scopes.includes(requiredScope);
};

type McpArgs = Readonly<Record<string, string | number | boolean | null | readonly string[]>>;

const readStringArg = (args: McpArgs, key: string): string | undefined =>
  Option.getOrUndefined(Schema.decodeUnknownOption(Schema.String)(args[key]));

const readIntArg = (args: McpArgs, key: string): number | undefined =>
  Option.getOrUndefined(Schema.decodeUnknownOption(Schema.Int)(args[key]));

const readStringArrayArg = (args: McpArgs, key: string): readonly string[] =>
  Option.getOrElse(Schema.decodeUnknownOption(Schema.Array(Schema.String))(args[key]), () => []);

const validatePostCopy = (platform: SocialPlatform, text: string) => {
  const rules = platformRules[platform];
  const primaryLimit = rules.textLimits[0];
  const maxCharacters = primaryLimit?.maximum ?? 3000;
  const characterCount = measureText(text, primaryLimit?.unit ?? "graphemes");
  const links = xLinksIn(text);
  const warnings: string[] = [];

  if (characterCount > maxCharacters) {
    warnings.push(
      `Text length (${String(characterCount)}) exceeds ${platform} limit (${String(maxCharacters)}).`,
    );
  }

  if (platform === "x" && links.length > 0) {
    warnings.push(
      `X link-post cost guardrail: ${String(links.length)} link(s) detected ($0.20 X API surcharge per link post).`,
    );
  }

  return {
    characterCount,
    linkCount: links.length,
    maxCharacters,
    valid: characterCount > 0 && characterCount <= maxCharacters,
    warnings,
  };
};

const buildPlatformSpecsPayload = () => ({
  adsNetworks: ["meta", "google"] as const,
  platforms: allSocialPlatforms.map((platform) => {
    const rules = platformRules[platform];
    const primaryLimit = rules.textLimits[0];

    return {
      maxCharacters: primaryLimit?.maximum ?? 3000,
      platform,
      supportsFirstComment: rules.followUps?.kind === "comment",
      supportsStories: platform === "instagram" || platform === "facebook",
      supportsThreads: rules.followUps?.kind === "thread",
    };
  }),
});

const McpPayloadTextCodec = Schema.fromJsonString(Schema.Unknown);

const okToolResult = <A>(
  id: string | number | null,
  payload: A,
): Effect.Effect<McpJsonRpcResponse> =>
  Effect.gen(function* () {
    const text = yield* Schema.encodeEffect(McpPayloadTextCodec)(payload).pipe(
      Effect.orElseSucceed(() => "{}"),
    );

    return {
      id,
      jsonrpc: "2.0" as const,
      result: {
        content: [{ text, type: "text" as const }],
      },
    };
  });

const errToolResult = (id: string | number | null, message: string): McpJsonRpcResponse => ({
  id,
  jsonrpc: "2.0",
  result: {
    content: [{ text: message, type: "text" }],
    isError: true,
  },
});

const requireWorkspaceId = (args: McpArgs, actor: Actor): WorkspaceId | null => {
  const fromArg = readStringArg(args, "workspaceId");
  if (fromArg !== undefined && fromArg.length > 0) {
    return WorkspaceId.make(fromArg);
  }

  if (actor._tag === "Member") {
    return actor.workspaceId;
  }

  return null;
};

/**
 * Handles one Streamable HTTP JSON-RPC 2.0 request for Peal's 24-tool Remote MCP server.
 * Enforces OAuth 2.1 / API-key scopes so:
 * - `workspace:write` can draft & submit for review, NEVER publish (`schedule_post` requires `workspace:publish`)
 * - `ads:propose` can propose Change Sheets, NEVER approve or spend money (human-owner only).
 */
export const handlePealMcpRequest = (headers: Headers.Headers, rawRequest: McpJsonRpcRequest) =>
  Effect.gen(function* () {
    const reqId = rawRequest.id ?? null;

    if (rawRequest.method === "initialize") {
      const res: McpJsonRpcResponse = {
        id: reqId,
        jsonrpc: "2.0",
        result: {
          capabilities: { tools: { listChanged: false } },
          protocolVersion: "2025-11-25",
          serverInfo: { name: "peal-mcp", version: "2.0.0" },
        },
      };

      return res;
    }

    if (rawRequest.method === "ping") {
      const res: McpJsonRpcResponse = { id: reqId, jsonrpc: "2.0", result: {} };

      return res;
    }

    if (rawRequest.method === "tools/list") {
      const res: McpJsonRpcResponse = {
        id: reqId,
        jsonrpc: "2.0",
        result: {
          tools: PEAL_MCP_TOOL_CATALOG.map((tool) => ({
            description: `${tool.description} [scope: ${tool.requiredScope}]`,
            inputSchema: {
              properties: {
                workspaceId: { type: "string" },
              },
              type: "object",
            },
            name: tool.name,
          })),
        },
      };

      return res;
    }

    if (rawRequest.method !== "tools/call" || rawRequest.params === undefined) {
      const res: McpJsonRpcResponse = {
        error: { code: -32601, message: `Unsupported MCP method "${rawRequest.method}"` },
        id: reqId,
        jsonrpc: "2.0",
      };

      return res;
    }

    const descriptor = mcpToolMap.get(rawRequest.params.name);
    if (descriptor === undefined) {
      const res: McpJsonRpcResponse = {
        error: {
          code: -32602,
          message: `Unknown or human-only tool "${rawRequest.params.name}". Peal exposes 24 curated MCP tools; ad-spend approvals and destructive billing actions require a human owner in the Peal UI.`,
        },
        id: reqId,
        jsonrpc: "2.0",
      };

      return res;
    }

    const auth = yield* AuthService;
    const actorOption = yield* auth.resolveHeaders(headers).pipe(Effect.option);
    if (Option.isNone(actorOption)) {
      const res: McpJsonRpcResponse = {
        error: {
          code: -32001,
          message: "Unauthorized: valid OAuth 2.1 or API key Bearer token required.",
        },
        id: reqId,
        jsonrpc: "2.0",
      };

      return res;
    }

    const actor = actorOption.value;
    if (!hasRequiredScope(actor, descriptor.requiredScope)) {
      const res: McpJsonRpcResponse = {
        error: {
          code: -32003,
          message: `Forbidden: tool "${descriptor.name}" requires scope "${descriptor.requiredScope}".`,
        },
        id: reqId,
        jsonrpc: "2.0",
      };

      return res;
    }

    const args = rawRequest.params.arguments ?? {};
    const wsId = requireWorkspaceId(args, actor);
    const nowMs = yield* Clock.currentTimeMillis;

    const access = yield* AccessApi.Client;
    const accounts = yield* AccountsApi.Client;
    const publishing = yield* PublishingApi.Client;
    const reviews = yield* ReviewsApi.Client;
    const ads = yield* AdsApi.Client;
    const analytics = yield* AnalyticsApi.Client;
    const mediaStorage = yield* MediaStorage;
    const config = yield* ServerConfig;
    const callOptions = { headers };

    const handleReadPost = Effect.gen(function* () {
      if (wsId === null) {
        return errToolResult(reqId, "workspaceId is required.");
      }

      const view = yield* publishing.WorkspacePosts.get(wsId, callOptions).pipe(Effect.option);
      const entries =
        Option.isSome(view) && view.value !== null
          ? Object.entries(view.value.posts).map(([id, post]) => ({
              liveVerification: "pending" as const,
              partCount: post.partCount,
              postId: id,
              previewText: post.previewText,
              scheduledAt: post.scheduledAt,
              status: post.status,
            }))
          : [];

      if (descriptor.name === "list_posts") {
        const listed = yield* okToolResult(reqId, { posts: entries });

        return listed;
      }

      const postIdRaw = readStringArg(args, "postId");
      const match = entries.find((item) => item.postId === postIdRaw);
      if (match === undefined) {
        return errToolResult(reqId, `Post "${postIdRaw ?? ""}" not found.`);
      }

      const found = yield* okToolResult(reqId, match);

      return found;
    });

    const handleProposeAd = (isBoost: boolean) =>
      Effect.gen(function* () {
        if (wsId === null) {
          return errToolResult(reqId, "workspaceId is required.");
        }

        const adAccountId = AdAccountId.make(readStringArg(args, "adAccountId") ?? "ad_default");
        const proposalId = AdChangeProposalId.make(
          readStringArg(args, "proposalId") ?? `prop_${String(nowMs)}`,
        );
        const network =
          readStringArg(args, "network") === "google" ? ("google" as const) : ("meta" as const);
        const proposedDailyBudgetCents =
          readIntArg(args, "proposedDailyBudgetCents") ??
          readIntArg(args, "dailyBudgetCents") ??
          2500;
        const rationale =
          readStringArg(args, "rationale") ??
          (isBoost ? "Boost top-performing organic post within spend ceiling" : "Proposed via MCP");
        const linkedPostRaw = readStringArg(args, "postId");

        const proposed = yield* ads
          .ProposeAdChange(
            new ProposeAdChange({
              adAccountId,
              campaignId: null,
              currentValue: readStringArg(args, "currentValue") ?? (isBoost ? "unboosted" : "0"),
              estimatedDailySpendDeltaCents:
                readIntArg(args, "estimatedDailySpendDeltaCents") ?? proposedDailyBudgetCents,
              field: readStringArg(args, "field") ?? (isBoost ? "boost_post" : "daily_budget"),
              kind: isBoost ? "boostOrganicPost" : "updateBudget",
              linkedPostId: linkedPostRaw !== undefined ? PostId.make(linkedPostRaw) : null,
              network,
              proposalId,
              proposedDailyBudgetCents,
              proposedValue:
                readStringArg(args, "proposedValue") ??
                (isBoost
                  ? `Boost post ${linkedPostRaw ?? ""} at $${String(proposedDailyBudgetCents / 100)}/day`
                  : String(proposedDailyBudgetCents)),
              rationale,
              targetRef: readStringArg(args, "targetRef") ?? linkedPostRaw ?? "camp_1",
              workspaceId: wsId,
            }),
            callOptions,
          )
          .pipe(Effect.result);

        if (Result.isFailure(proposed)) {
          return errToolResult(reqId, `ProposeAdChange failed: ${String(proposed.failure)}`);
        }

        const res = yield* okToolResult(reqId, {
          adAccountId,
          proposalId: proposed.success.reply.proposalId,
          requiresHumanOwnerApproval: true,
          status: "pendingApproval",
        });

        return res;
      });

    const handlers: Readonly<Record<PealMcpToolName, () => Effect.Effect<McpJsonRpcResponse>>> = {
      create_media_upload: () =>
        Effect.gen(function* () {
          if (wsId === null) {
            return errToolResult(reqId, "workspaceId is required.");
          }

          const filename = readStringArg(args, "filename") ?? "upload.png";
          const mimeType = readStringArg(args, "mimeType") ?? "image/png";
          const byteSize = readIntArg(args, "byteSize") ?? 1024;
          const mediaAssetId = MediaAssetId.make(`med_${String(nowMs)}`);

          const signed = yield* mediaStorage
            .presignUpload({ byteSize, filename, mediaAssetId, mimeType, workspaceId: wsId })
            .pipe(Effect.result);

          if (Result.isFailure(signed)) {
            return errToolResult(reqId, signed.failure.reason);
          }

          const res = yield* okToolResult(reqId, {
            expiresInSeconds: signed.success.expiresInSeconds,
            mediaAssetId,
            objectKey: signed.success.objectKey,
            publicUrl: signed.success.publicUrl,
            uploadUrl: signed.success.uploadUrl,
            zeroRecompression: true,
          });

          return res;
        }),
      create_post: () =>
        Effect.gen(function* () {
          if (wsId === null) {
            return errToolResult(reqId, "workspaceId is required.");
          }

          const text = readStringArg(args, "text") ?? "";
          const targetAccountIds = readStringArrayArg(args, "targetAccountIds");
          const threadParts = readStringArrayArg(args, "threadParts");
          const postId = PostId.make(readStringArg(args, "postId") ?? `post_${String(nowMs)}`);
          const rawPlatform = readStringArg(args, "platform") ?? "linkedin";
          const platform = Option.getOrElse(
            Schema.decodeUnknownOption(SocialPlatform)(rawPlatform),
            () => "linkedin" as const,
          );

          const targets = (targetAccountIds.length > 0 ? targetAccountIds : ["soc_default"]).map(
            (accId, idx) => ({
              platform,
              socialAccountId: SocialAccountId.make(accId),
              targetId: PostTargetId.make(`${postId}_t_${String(idx + 1)}`),
            }),
          );

          const parts = [text, ...threadParts].map((partText) => ({
            mediaIds: [] as readonly MediaAssetId[],
            text: partText,
          }));

          const created = yield* publishing
            .CreatePost(
              new CreatePost({
                idempotencyKey: `mcp_${postId}`,
                parts,
                postId,
                targets,
                workspaceId: wsId,
              }),
              callOptions,
            )
            .pipe(Effect.result);

          if (Result.isFailure(created)) {
            return errToolResult(reqId, `CreatePost failed: ${String(created.failure)}`);
          }

          const res = yield* okToolResult(reqId, {
            postId: created.success.reply.postId,
            status: "draft",
            workspaceId: wsId,
          });

          return res;
        }),
      create_review_batch_link: () =>
        Effect.gen(function* () {
          if (wsId === null) {
            return errToolResult(reqId, "workspaceId is required.");
          }

          const title = readStringArg(args, "title") ?? "Weekly Client Review";
          const postIds = readStringArrayArg(args, "postIds").map((id) => PostId.make(id));
          const reviewBatchId = ReviewBatchId.make(
            readStringArg(args, "batchId") ?? `rev_${String(nowMs)}`,
          );

          const created = yield* reviews
            .CreateReviewBatch(
              new CreateReviewBatch({
                expiresAt: DateTime.makeUnsafe("2026-12-30T00:00:00.000Z"),
                postIds,
                reviewBatchId,
                title,
                tokenDigest: Redacted.make(`sha256_${reviewBatchId}`),
                workspaceId: wsId,
              }),
              callOptions,
            )
            .pipe(Effect.result);

          if (Result.isFailure(created)) {
            return errToolResult(reqId, `CreateReviewBatch failed: ${String(created.failure)}`);
          }

          const res = yield* okToolResult(reqId, {
            batchId: reviewBatchId,
            postIds,
            reviewUrl: `${config.appUrl.replace(/\/+$/u, "")}/review/${reviewBatchId}`,
            status: "open",
            title,
          });

          return res;
        }),
      get_ad_change_status: () =>
        Effect.gen(function* () {
          if (wsId === null) {
            return errToolResult(reqId, "workspaceId is required.");
          }

          const proposalIdRaw = readStringArg(args, "proposalId");
          const view = yield* ads.WorkspaceAds.get(wsId, callOptions).pipe(Effect.option);
          const proposal =
            Option.isSome(view) && view.value !== null && proposalIdRaw !== undefined
              ? view.value.proposals[proposalIdRaw]
              : undefined;
          if (proposal === undefined) {
            return errToolResult(reqId, `Ad proposal "${proposalIdRaw ?? ""}" not found.`);
          }

          const res = yield* okToolResult(reqId, { proposalId: proposalIdRaw, ...proposal });

          return res;
        }),
      get_ad_performance: () =>
        Effect.gen(function* () {
          if (wsId === null) {
            return errToolResult(reqId, "workspaceId is required.");
          }

          const view = yield* analytics.WorkspaceAnalytics.get(wsId, callOptions).pipe(
            Effect.option,
          );
          const campaigns =
            Option.isSome(view) && view.value !== null
              ? Object.values(view.value.paidCampaigns)
              : [];
          const res = yield* okToolResult(reqId, {
            campaigns,
            metricScope: "paid_only_with_explicit_attribution_window",
          });

          return res;
        }),
      get_delivery_status: () => handleReadPost,
      get_platform_specs: () => okToolResult(reqId, buildPlatformSpecsPayload()),
      get_post: () => handleReadPost,
      get_post_metrics: () =>
        Effect.gen(function* () {
          if (wsId === null) {
            return errToolResult(reqId, "workspaceId is required.");
          }

          const view = yield* analytics.WorkspaceAnalytics.get(wsId, callOptions).pipe(
            Effect.option,
          );
          const posts =
            Option.isSome(view) && view.value !== null
              ? Object.values(view.value.organicPosts).toSorted(
                  (a, b) => b.impressions - a.impressions,
                )
              : [];
          const res = yield* okToolResult(reqId, {
            metricScope: "organic_only_never_summed_with_paid",
            posts,
          });

          return res;
        }),
      get_review_status: () =>
        Effect.gen(function* () {
          if (wsId === null) {
            return errToolResult(reqId, "workspaceId is required.");
          }

          const view = yield* reviews.WorkspaceReviews.get(wsId, callOptions).pipe(Effect.option);
          const batchIdRaw = readStringArg(args, "batchId");
          const batch =
            Option.isSome(view) && view.value !== null && batchIdRaw !== undefined
              ? view.value.batches[batchIdRaw]
              : undefined;
          if (batch === undefined) {
            return errToolResult(reqId, `Review batch "${batchIdRaw ?? ""}" not found.`);
          }

          const res = yield* okToolResult(reqId, { batchId: batchIdRaw, ...batch });

          return res;
        }),
      list_ad_accounts: () =>
        Effect.gen(function* () {
          if (wsId === null) {
            return errToolResult(reqId, "workspaceId is required.");
          }

          const view = yield* ads.WorkspaceAds.get(wsId, callOptions).pipe(Effect.option);
          const accountsList =
            Option.isSome(view) && view.value !== null
              ? Object.entries(view.value.accounts).map(([id, acc]) => ({
                  adAccountId: id,
                  ceiling: acc.ceiling,
                  currentMonthSpendCents: acc.currentMonthSpendCents,
                  displayName: acc.displayName,
                  network: acc.network,
                  status: acc.status,
                }))
              : [];
          const res = yield* okToolResult(reqId, { accounts: accountsList });

          return res;
        }),
      list_channels: () =>
        Effect.gen(function* () {
          if (wsId === null) {
            return errToolResult(reqId, "workspaceId is required.");
          }

          const view = yield* accounts.WorkspaceChannels.get(wsId, callOptions).pipe(Effect.option);
          const channels =
            Option.isSome(view) && view.value !== null
              ? Object.entries(view.value.channels).map(([id, item]) => ({
                  displayName: item.displayName,
                  handle: item.handle,
                  platform: item.platform,
                  socialAccountId: id,
                  status: item.status,
                }))
              : [];
          const res = yield* okToolResult(reqId, { channels });

          return res;
        }),
      list_media: () =>
        wsId === null
          ? Effect.succeed(errToolResult(reqId, "workspaceId is required."))
          : okToolResult(reqId, { media: [], workspaceId: wsId }),
      list_posts: () => handleReadPost,
      list_queue_slots: () =>
        okToolResult(reqId, {
          slots: [
            { dayOfWeek: 2, time: "09:00", timeZone: "America/New_York" },
            { dayOfWeek: 4, time: "13:00", timeZone: "America/New_York" },
          ],
        }),
      list_search_terms: () =>
        okToolResult(reqId, {
          network: "google",
          terms: [],
        }),
      list_top_posts: () =>
        Effect.gen(function* () {
          if (wsId === null) {
            return errToolResult(reqId, "workspaceId is required.");
          }

          const view = yield* analytics.WorkspaceAnalytics.get(wsId, callOptions).pipe(
            Effect.option,
          );
          const posts =
            Option.isSome(view) && view.value !== null
              ? Object.values(view.value.organicPosts).toSorted(
                  (a, b) => b.impressions - a.impressions,
                )
              : [];
          const res = yield* okToolResult(reqId, {
            metricScope: "organic_only_never_summed_with_paid",
            posts,
          });

          return res;
        }),
      list_workspaces: () =>
        Effect.gen(function* () {
          if (wsId === null) {
            const res = yield* okToolResult(reqId, { workspaces: [] });

            return res;
          }

          const view = yield* access.WorkspaceMembers.get(wsId, callOptions).pipe(Effect.option);
          const workspaces =
            Option.isSome(view) && view.value !== null && !view.value.erased
              ? [
                  {
                    name: view.value.name,
                    slug: view.value.slug,
                    timeZone: view.value.timeZone,
                    workspaceId: wsId,
                  },
                ]
              : [];
          const res = yield* okToolResult(reqId, { workspaces });

          return res;
        }),
      propose_ad_change: () => handleProposeAd(false),
      propose_post_boost: () => handleProposeAd(true),
      schedule_post: () =>
        Effect.gen(function* () {
          if (wsId === null) {
            return errToolResult(reqId, "workspaceId is required.");
          }

          const postIdRaw = readStringArg(args, "postId");
          const scheduledAtIso =
            readStringArg(args, "scheduledForIso") ?? "2026-12-20T15:00:00.000Z";
          if (postIdRaw === undefined) {
            return errToolResult(reqId, "postId is required.");
          }

          const postId = PostId.make(postIdRaw);
          const scheduled = yield* publishing
            .SchedulePost(
              new SchedulePost({
                postId,
                scheduledAt: DateTime.makeUnsafe(scheduledAtIso),
                timeZone: TimeZone.make("America/New_York"),
                workspaceId: wsId,
              }),
              callOptions,
            )
            .pipe(Effect.result);

          if (Result.isFailure(scheduled)) {
            return errToolResult(reqId, `SchedulePost failed: ${String(scheduled.failure)}`);
          }

          const res = yield* okToolResult(reqId, {
            postId,
            scheduledForIso: scheduledAtIso,
            status: "scheduled",
          });

          return res;
        }),
      submit_for_review: () =>
        Effect.gen(function* () {
          if (wsId === null) {
            return errToolResult(reqId, "workspaceId is required.");
          }

          const postIdRaw = readStringArg(args, "postId");
          if (postIdRaw === undefined) {
            return errToolResult(reqId, "postId is required.");
          }

          const submitted = yield* publishing
            .SubmitPostForReview(
              new SubmitPostForReview({
                postId: PostId.make(postIdRaw),
                workspaceId: wsId,
              }),
              callOptions,
            )
            .pipe(Effect.result);

          if (Result.isFailure(submitted)) {
            return errToolResult(reqId, `SubmitPostForReview failed: ${String(submitted.failure)}`);
          }

          const res = yield* okToolResult(reqId, { postId: postIdRaw, status: "inReview" });

          return res;
        }),
      update_post: () =>
        Effect.gen(function* () {
          if (wsId === null) {
            return errToolResult(reqId, "workspaceId is required.");
          }

          const postIdRaw = readStringArg(args, "postId");
          const text = readStringArg(args, "text");
          if (postIdRaw === undefined || text === undefined) {
            return errToolResult(reqId, "postId and text are required.");
          }

          const postId = PostId.make(postIdRaw);
          const updated = yield* publishing
            .UpdatePost(
              new UpdatePost({
                parts: [{ mediaIds: [], text }],
                postId,
                targets: [
                  {
                    platform: "linkedin",
                    socialAccountId: SocialAccountId.make("soc_default"),
                    targetId: PostTargetId.make(`${postId}_t_1`),
                  },
                ],
                workspaceId: wsId,
              }),
              callOptions,
            )
            .pipe(Effect.result);

          if (Result.isFailure(updated)) {
            return errToolResult(reqId, `UpdatePost failed: ${String(updated.failure)}`);
          }

          const res = yield* okToolResult(reqId, { postId, updated: true });

          return res;
        }),
      validate_post: () => {
        const rawPlatform = readStringArg(args, "platform") ?? "linkedin";
        const decodedPlatform = Schema.decodeUnknownOption(SocialPlatform)(rawPlatform);
        if (Option.isNone(decodedPlatform)) {
          return Effect.succeed(errToolResult(reqId, `Unsupported platform "${rawPlatform}".`));
        }

        const text = readStringArg(args, "text") ?? "";

        return okToolResult(reqId, validatePostCopy(decodedPlatform.value, text));
      },
    };

    const response = yield* handlers[descriptor.name]();

    return response;
  });
