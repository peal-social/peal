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
} from "@peal/domain";
import {
  ApiValidationError,
  CreatePostRequest,
  CreateReviewBatchRequest,
  PresignMediaRequest,
  ProposeAdChangeRequest,
  ProposePostBoostRequest,
  SchedulePostRequest,
  ValidatePostRequest,
  buildPealOpenApiDocument,
} from "@peal/shared/Api";
import {
  AdChangeProposalId,
  MediaAssetId,
  PostId,
  PostTargetId,
  ReviewBatchId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import { measureText, platformRules, xLinksIn } from "@peal/shared/PostText";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { ServerConfig } from "../config/ServerConfig.ts";
import {
  McpJsonRpcRequest,
  buildOAuthProtectedResourceMetadata,
  handlePealMcpRequest,
} from "../mcp/PealMcpServer.ts";
import { MediaStorage } from "../media/MediaStorage.ts";
import { handleHealthCheck } from "../runtime/PealRuntime.ts";

const JsonCodec = Schema.fromJsonString(Schema.Unknown);

const jsonResponse = <A>(payload: A, status = 200): Effect.Effect<Response> =>
  Effect.gen(function* () {
    const body = yield* Schema.encodeEffect(JsonCodec)(payload).pipe(
      Effect.orElseSucceed(() => "{}"),
    );

    return new Response(body, {
      headers: { "content-type": "application/json; charset=utf-8" },
      status,
    });
  });

const decodeBody = <S extends Schema.Top>(
  request: Request,
  schema: S,
): Effect.Effect<S["Type"], ApiValidationError, S["DecodingServices"]> =>
  Effect.gen(function* () {
    const rawText = yield* Effect.tryPromise({
      catch: () => new ApiValidationError({ message: "Failed to read JSON request body" }),
      try: () => request.text(),
    });
    const decoded = yield* Schema.decodeEffect(Schema.fromJsonString(schema))(rawText).pipe(
      Effect.mapError((err) => new ApiValidationError({ message: String(err) })),
    );

    return decoded;
  });

const headersFromWebRequest = (request: Request): Headers.Headers => {
  const entries: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    entries[key.toLowerCase()] = value;
  });

  return Headers.fromInput(entries);
};

/**
 * Handles any incoming Web `Request` for Peal's unified HTTP surface:
 * - `GET /healthz` & `GET /v1/health` (with `x-posthog-session-id` span correlation)
 * - `GET /openapi.json` (canonical OpenAPI 3.1.0 from `@peal/shared/Api`)
 * - `GET /.well-known/oauth-protected-resource` (RFC 9728 OAuth 2.1 MCP metadata)
 * - `POST /api/mcp` (Streamable HTTP 24-tool Remote MCP server)
 * - `/v1/...` REST endpoints matching `@peal-social/sdk`
 */
export const handlePealHttpRequest = (request: Request) =>
  Effect.gen(function* () {
    const url = new URL(request.url, "http://localhost");
    const pathname = url.pathname;
    const method = request.method.toUpperCase();
    const headers = headersFromWebRequest(request);
    const config = yield* ServerConfig;

    if (method === "GET" && (pathname === "/healthz" || pathname === "/v1/health")) {
      const health = yield* handleHealthCheck(headers);
      const res = yield* jsonResponse(health);

      return res;
    }

    if (method === "GET" && pathname === "/openapi.json") {
      const res = yield* jsonResponse(buildPealOpenApiDocument());

      return res;
    }

    if (method === "GET" && pathname === "/.well-known/oauth-protected-resource") {
      const res = yield* jsonResponse(buildOAuthProtectedResourceMetadata(config.apiUrl));

      return res;
    }

    if (method === "POST" && pathname === "/api/mcp") {
      const parsed = yield* decodeBody(request, McpJsonRpcRequest).pipe(Effect.result);
      if (Result.isFailure(parsed)) {
        const res = yield* jsonResponse(
          { error: { code: -32700, message: parsed.failure.message }, id: null, jsonrpc: "2.0" },
          400,
        );

        return res;
      }

      const mcpResponse = yield* handlePealMcpRequest(headers, parsed.success);
      const res = yield* jsonResponse(mcpResponse);

      return res;
    }

    if (method === "GET" && pathname === "/v1/platforms") {
      const res = yield* jsonResponse({
        adsNetworks: ["meta", "google"],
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

      return res;
    }

    const callOptions = { headers };
    const nowMs = yield* Clock.currentTimeMillis;

    const wsMatch = /^\/v1\/workspaces\/([^/]+)(\/.*)?$/u.exec(pathname);
    if (wsMatch !== null) {
      const wsId = WorkspaceId.make(decodeURIComponent(wsMatch[1] ?? ""));
      const subPath = wsMatch[2] ?? "";

      if (method === "GET" && subPath === "/channels") {
        const accounts = yield* AccountsApi.Client;
        const view = yield* accounts.WorkspaceChannels.get(wsId, callOptions).pipe(Effect.result);
        if (Result.isFailure(view)) {
          const res = yield* jsonResponse({ error: String(view.failure) }, 403);

          return res;
        }

        const channels =
          view.success !== null
            ? Object.entries(view.success.channels).map(([id, item]) => ({
                displayName: item.displayName,
                handle: item.handle,
                platform: item.platform,
                socialAccountId: id,
                status: item.status,
              }))
            : [];
        const res = yield* jsonResponse({ channels });

        return res;
      }

      if (method === "POST" && subPath === "/media/presign") {
        const payload = yield* decodeBody(request, PresignMediaRequest).pipe(Effect.result);
        if (Result.isFailure(payload)) {
          const res = yield* jsonResponse({ error: payload.failure.message }, 400);

          return res;
        }

        const storage = yield* MediaStorage;
        const mediaAssetId = MediaAssetId.make(`med_${String(nowMs)}`);
        const signed = yield* storage
          .presignUpload({
            byteSize: payload.success.byteSize,
            filename: payload.success.filename,
            mediaAssetId,
            mimeType: payload.success.mimeType,
            workspaceId: wsId,
          })
          .pipe(Effect.result);
        if (Result.isFailure(signed)) {
          const res = yield* jsonResponse({ error: signed.failure.reason }, 400);

          return res;
        }

        const res = yield* jsonResponse({
          expiresInSeconds: signed.success.expiresInSeconds,
          mediaAssetId,
          objectKey: signed.success.objectKey,
          publicUrl: signed.success.publicUrl,
          uploadUrl: signed.success.uploadUrl,
          zeroRecompression: true,
        });

        return res;
      }

      if (method === "POST" && subPath === "/posts/validate") {
        const payload = yield* decodeBody(request, ValidatePostRequest).pipe(Effect.result);
        if (Result.isFailure(payload)) {
          const res = yield* jsonResponse({ error: payload.failure.message }, 400);

          return res;
        }

        const rules = platformRules[payload.success.platform];
        const primaryLimit = rules.textLimits[0];
        const maxCharacters = primaryLimit?.maximum ?? 3000;
        const characterCount = measureText(payload.success.text, primaryLimit?.unit ?? "graphemes");
        const links = xLinksIn(payload.success.text);
        const warnings: string[] = [];
        if (characterCount > maxCharacters) {
          warnings.push(`Exceeds ${payload.success.platform} limit of ${String(maxCharacters)}.`);
        }

        if (payload.success.platform === "x" && links.length > 0) {
          warnings.push("X link post carries $0.20 X API surcharge.");
        }

        const res = yield* jsonResponse({
          characterCount,
          linkCount: links.length,
          maxCharacters,
          valid: characterCount > 0 && characterCount <= maxCharacters,
          warnings,
        });

        return res;
      }

      if (method === "POST" && subPath === "/posts") {
        const payload = yield* decodeBody(request, CreatePostRequest).pipe(Effect.result);
        if (Result.isFailure(payload)) {
          const res = yield* jsonResponse({ error: payload.failure.message }, 400);

          return res;
        }

        const publishing = yield* PublishingApi.Client;
        const postId = PostId.make(`post_${String(nowMs)}`);
        const created = yield* publishing
          .CreatePost(
            new CreatePost({
              idempotencyKey: `http_${postId}`,
              parts: [payload.success.text, ...(payload.success.threadParts ?? [])].map((text) => ({
                mediaIds: payload.success.mediaAssetIds ?? [],
                text,
              })),
              postId,
              targets: payload.success.targetAccountIds.map((accId, idx) => ({
                platform: "linkedin",
                socialAccountId: accId,
                targetId: PostTargetId.make(`${postId}_t_${String(idx + 1)}`),
              })),
              workspaceId: wsId,
            }),
            callOptions,
          )
          .pipe(Effect.result);

        if (Result.isFailure(created)) {
          const res = yield* jsonResponse({ error: String(created.failure) }, 403);

          return res;
        }

        const res = yield* jsonResponse(
          {
            liveVerification: "pending",
            postId: created.success.reply.postId,
            scheduledForIso: null,
            status: "draft",
            targetAccountIds: payload.success.targetAccountIds,
            text: payload.success.text,
            workspaceId: wsId,
          },
          201,
        );

        return res;
      }

      if (method === "GET" && subPath === "/posts") {
        const publishing = yield* PublishingApi.Client;
        const view = yield* publishing.WorkspacePosts.get(wsId, callOptions).pipe(Effect.result);
        if (Result.isFailure(view)) {
          const res = yield* jsonResponse({ error: String(view.failure) }, 403);

          return res;
        }

        const posts =
          view.success !== null
            ? Object.entries(view.success.posts).map(([id, post]) => ({
                liveVerification: "pending",
                postId: id,
                scheduledForIso:
                  post.scheduledAt !== null ? DateTime.formatIso(post.scheduledAt) : null,
                status: post.status,
                targetAccountIds: [],
                text: post.previewText,
                workspaceId: wsId,
              }))
            : [];
        const res = yield* jsonResponse({ posts });

        return res;
      }

      const scheduleMatch = /^\/posts\/([^/]+)\/schedule$/u.exec(subPath);
      if (method === "POST" && scheduleMatch !== null) {
        const postId = PostId.make(decodeURIComponent(scheduleMatch[1] ?? ""));
        const payload = yield* decodeBody(request, SchedulePostRequest).pipe(Effect.result);
        if (Result.isFailure(payload)) {
          const res = yield* jsonResponse({ error: payload.failure.message }, 400);

          return res;
        }

        const publishing = yield* PublishingApi.Client;
        const scheduled = yield* publishing
          .SchedulePost(
            new SchedulePost({
              postId,
              scheduledAt: DateTime.makeUnsafe(payload.success.scheduledForIso),
              timeZone: TimeZone.make("America/New_York"),
              workspaceId: wsId,
            }),
            callOptions,
          )
          .pipe(Effect.result);

        if (Result.isFailure(scheduled)) {
          const res = yield* jsonResponse({ error: String(scheduled.failure) }, 403);

          return res;
        }

        const res = yield* jsonResponse({
          liveVerification: "pending",
          postId,
          scheduledForIso: payload.success.scheduledForIso,
          status: "scheduled",
          targetAccountIds: [],
          text: "",
          workspaceId: wsId,
        });

        return res;
      }

      if (method === "POST" && subPath === "/reviews") {
        const payload = yield* decodeBody(request, CreateReviewBatchRequest).pipe(Effect.result);
        if (Result.isFailure(payload)) {
          const res = yield* jsonResponse({ error: payload.failure.message }, 400);

          return res;
        }

        const reviews = yield* ReviewsApi.Client;
        const batchId = ReviewBatchId.make(`rev_${String(nowMs)}`);
        const created = yield* reviews
          .CreateReviewBatch(
            new CreateReviewBatch({
              expiresAt: DateTime.makeUnsafe("2026-12-30T00:00:00.000Z"),
              postIds: payload.success.postIds,
              reviewBatchId: batchId,
              title: payload.success.title,
              tokenDigest: Redacted.make(`sha256_${batchId}`),
              workspaceId: wsId,
            }),
            callOptions,
          )
          .pipe(Effect.result);

        if (Result.isFailure(created)) {
          const res = yield* jsonResponse({ error: String(created.failure) }, 403);

          return res;
        }

        const res = yield* jsonResponse(
          {
            batchId,
            postIds: payload.success.postIds,
            reviewUrl: `${config.appUrl.replace(/\/+$/u, "")}/review/${batchId}`,
            status: "open",
            title: payload.success.title,
          },
          201,
        );

        return res;
      }

      if (method === "GET" && subPath === "/ads/accounts") {
        const ads = yield* AdsApi.Client;
        const view = yield* ads.WorkspaceAds.get(wsId, callOptions).pipe(Effect.result);
        if (Result.isFailure(view)) {
          const res = yield* jsonResponse({ error: String(view.failure) }, 403);

          return res;
        }

        const accountsList =
          view.success !== null
            ? Object.entries(view.success.accounts).map(([id, acc]) => ({
                adAccountId: id,
                dailyBudgetCapCents: acc.ceiling.dailyBudgetCapCents,
                defaultAttributionWindow: "1d_view_7d_click",
                displayName: acc.displayName,
                externalAccountId: id,
                monthlySpendCeilingCents: acc.ceiling.monthlySpendCeilingCents,
                network: acc.network,
                status: acc.status,
              }))
            : [];
        const res = yield* jsonResponse({ accounts: accountsList });

        return res;
      }

      if (method === "POST" && subPath === "/ads/proposals") {
        const payload = yield* decodeBody(request, ProposeAdChangeRequest).pipe(Effect.result);
        if (Result.isFailure(payload)) {
          const res = yield* jsonResponse({ error: payload.failure.message }, 400);

          return res;
        }

        const ads = yield* AdsApi.Client;
        const proposalId = AdChangeProposalId.make(`prop_${String(nowMs)}`);
        const created = yield* ads
          .ProposeAdChange(
            new ProposeAdChange({
              adAccountId: payload.success.adAccountId,
              campaignId: null,
              currentValue: payload.success.currentValue,
              estimatedDailySpendDeltaCents: payload.success.estimatedDailySpendDeltaCents,
              field: payload.success.field,
              kind: payload.success.kind,
              linkedPostId: null,
              network: payload.success.network,
              proposalId,
              proposedDailyBudgetCents: payload.success.proposedDailyBudgetCents,
              proposedValue: payload.success.proposedValue,
              rationale: payload.success.rationale,
              targetRef: payload.success.targetRef,
              workspaceId: wsId,
            }),
            callOptions,
          )
          .pipe(Effect.result);

        if (Result.isFailure(created)) {
          const res = yield* jsonResponse({ error: String(created.failure) }, 403);

          return res;
        }

        const res = yield* jsonResponse(
          {
            adAccountId: payload.success.adAccountId,
            currentValue: payload.success.currentValue,
            field: payload.success.field,
            kind: payload.success.kind,
            liveVerifiedValue: null,
            network: payload.success.network,
            proposalId: created.success.reply.proposalId,
            proposedValue: payload.success.proposedValue,
            rationale: payload.success.rationale,
            status: "pendingApproval",
            targetRef: payload.success.targetRef,
          },
          201,
        );

        return res;
      }

      if (method === "POST" && subPath === "/ads/boost") {
        const payload = yield* decodeBody(request, ProposePostBoostRequest).pipe(Effect.result);
        if (Result.isFailure(payload)) {
          const res = yield* jsonResponse({ error: payload.failure.message }, 400);

          return res;
        }

        const ads = yield* AdsApi.Client;
        const proposalId = AdChangeProposalId.make(`boost_${String(nowMs)}`);
        const proposedValue = `Boost ${payload.success.postId} for ${String(payload.success.durationDays)}d at $${String(payload.success.dailyBudgetCents / 100)}/day`;

        const created = yield* ads
          .ProposeAdChange(
            new ProposeAdChange({
              adAccountId: payload.success.adAccountId,
              campaignId: null,
              currentValue: "unboosted",
              estimatedDailySpendDeltaCents: payload.success.dailyBudgetCents,
              field: "boost_post",
              kind: "boostOrganicPost",
              linkedPostId: payload.success.postId,
              network: "meta",
              proposalId,
              proposedDailyBudgetCents: payload.success.dailyBudgetCents,
              proposedValue,
              rationale: payload.success.rationale,
              targetRef: payload.success.postId,
              workspaceId: wsId,
            }),
            callOptions,
          )
          .pipe(Effect.result);

        if (Result.isFailure(created)) {
          const res = yield* jsonResponse({ error: String(created.failure) }, 403);

          return res;
        }

        const res = yield* jsonResponse(
          {
            adAccountId: payload.success.adAccountId,
            currentValue: "unboosted",
            field: "boost_post",
            kind: "boostOrganicPost",
            liveVerifiedValue: null,
            network: "meta",
            proposalId: created.success.reply.proposalId,
            proposedValue,
            rationale: payload.success.rationale,
            status: "pendingApproval",
            targetRef: payload.success.postId,
          },
          201,
        );

        return res;
      }

      if (
        method === "GET" &&
        (subPath === "/analytics/posts" || subPath === "/analytics/top-posts")
      ) {
        const analytics = yield* AnalyticsApi.Client;
        const view = yield* analytics.WorkspaceAnalytics.get(wsId, callOptions).pipe(Effect.result);
        if (Result.isFailure(view)) {
          const res = yield* jsonResponse({ error: String(view.failure) }, 403);

          return res;
        }

        const metrics =
          view.success !== null
            ? Object.entries(view.success.organicPosts).map(([key, row]) => ({
                clicks: 0,
                comments: row.comments,
                externalPostId: key,
                impressions: row.impressions,
                likes: row.likes,
                platform: row.platform,
                shares: row.shares,
                source: row.source,
              }))
            : [];
        const res = yield* jsonResponse(
          subPath === "/analytics/top-posts" ? { posts: metrics } : { metrics },
        );

        return res;
      }
    }

    if (method === "GET" && pathname === "/v1/workspaces") {
      const access = yield* AccessApi.Client;
      const wsIdParam = url.searchParams.get("workspaceId");
      if (wsIdParam === null) {
        const res = yield* jsonResponse({ workspaces: [] });

        return res;
      }

      const wsId = WorkspaceId.make(wsIdParam);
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
      const res = yield* jsonResponse({ workspaces });

      return res;
    }

    const notFound = yield* jsonResponse({ error: `Route not found: ${method} ${pathname}` }, 404);

    return notFound;
  });
