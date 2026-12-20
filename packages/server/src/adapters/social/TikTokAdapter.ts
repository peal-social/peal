import * as TikTokBusinessCredentials from "@distilled.cloud/tiktok-business/Credentials";
import { createBusinessComment } from "@distilled.cloud/tiktok-business/tiktok-business";
import { validateTikTokDisclosures } from "@peal/shared/PostText";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { PublicHttpShape } from "../../outbound/PublicHttp.ts";
import { fetchMediaBytes, uploadBinaryPut } from "./MediaFetch.ts";
import type { SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, classifyDistilledError } from "./SocialAdapter.ts";

export const TIKTOK_MIN_CHUNK_BYTES = 5 * 1024 * 1024;
export const TIKTOK_DEFAULT_CHUNK_BYTES = 10 * 1024 * 1024;
export const TIKTOK_MAX_CHUNK_BYTES = 64 * 1024 * 1024;
const TIKTOK_MAX_CHUNKS = 1000;

const TIKTOK_CREATOR_INFO_URL = "https://open.tiktokapis.com/v2/post/publish/creator_info/query/";
const TIKTOK_DIRECT_INIT_URL = "https://open.tiktokapis.com/v2/post/publish/video/init/";
const TIKTOK_INBOX_INIT_URL = "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/";
const TIKTOK_STATUS_FETCH_URL = "https://open.tiktokapis.com/v2/post/publish/status/fetch/";

const UNVERIFIED_STORAGE_HOST_SUFFIXES = [
  ".r2.cloudflarestorage.com",
  ".r2.dev",
  ".amazonaws.com",
  ".storage.googleapis.com",
  ".blob.core.windows.net",
] as const;

const UNVERIFIED_STORAGE_EXACT_HOSTS = new Set([
  "r2.cloudflarestorage.com",
  "amazonaws.com",
  "storage.googleapis.com",
]);

const PRESIGNED_QUERY_PARAMS = ["x-amz-signature", "x-amz-credential", "x-goog-signature"] as const;

export interface TikTokAdapterOptions {
  /** Override chunk size (bytes) used for `FILE_UPLOAD` planning. Defaults to 10 MiB. */
  readonly preferredChunkBytes?: number;
  /**
   * Media transfer strategy for TikTok Content Posting API v2:
   * - `"auto"` (default): uses `FILE_UPLOAD` for local paths or URLs outside `verifiedPullOrigins`
   *   (e.g. unset `S3_PUBLIC_BASE_URL` or unverified R2/S3 hosts), otherwise tries `PULL_FROM_URL`
   *   and automatically falls back to `FILE_UPLOAD` if TikTok returns `url_ownership_unverified`.
   * - `"file_upload"`: always streams binary video bytes via `FILE_UPLOAD`.
   * - `"pull_from_url"`: strictly uses `PULL_FROM_URL` without automatic `FILE_UPLOAD` fallback.
   */
  readonly uploadMode?: "auto" | "file_upload" | "pull_from_url";
  /**
   * Verified URL origins/prefixes eligible for `PULL_FROM_URL`.
   * When provided and empty (e.g. `S3_PUBLIC_BASE_URL` unset), `"auto"` proactively selects `FILE_UPLOAD`.
   */
  readonly verifiedPullOrigins?: readonly string[];
}

export interface TikTokUploadChunk {
  readonly byteLength: number;
  readonly firstByte: number;
  readonly lastByte: number;
}

export interface TikTokUploadPlan {
  readonly chunkSize: number;
  readonly chunks: readonly TikTokUploadChunk[];
  readonly totalChunkCount: number;
  readonly videoSize: number;
}

const TikTokApiErrorSchema = Schema.Struct({
  code: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
});

const TikTokCreatorInfoResponse = Schema.Struct({
  data: Schema.optional(
    Schema.Struct({
      comment_disabled: Schema.optional(Schema.Boolean),
      creator_nickname: Schema.optional(Schema.String),
      creator_username: Schema.optional(Schema.String),
      duet_disabled: Schema.optional(Schema.Boolean),
      max_video_post_duration_sec: Schema.optional(Schema.Finite),
      privacy_level_options: Schema.optional(Schema.Array(Schema.String)),
      stitch_disabled: Schema.optional(Schema.Boolean),
    }),
  ),
  error: Schema.optional(TikTokApiErrorSchema),
});

const TikTokPublishInitResponse = Schema.Struct({
  data: Schema.optional(
    Schema.Struct({
      publish_id: Schema.optional(Schema.String),
      upload_url: Schema.optional(Schema.String),
    }),
  ),
  error: Schema.optional(TikTokApiErrorSchema),
});

const TikTokErrorEnvelopeJson = Schema.fromJsonString(
  Schema.Struct({
    error: Schema.optional(TikTokApiErrorSchema),
  }),
);

const TikTokStatusFetchResponse = Schema.Struct({
  data: Schema.optional(
    Schema.Struct({
      fail_reason: Schema.optional(Schema.String),
      publicaly_available_post_id: Schema.optional(
        Schema.Array(Schema.Union([Schema.String, Schema.Finite])),
      ),
      status: Schema.optional(Schema.String),
    }),
  ),
});

/**
 * Computes TikTok Content Posting API v2 `FILE_UPLOAD` chunk parameters.
 * TikTok expects `total_chunk_count = Math.floor(video_size / chunk_size)` with the final chunk
 * absorbing any trailing remainder bytes (up to 128 MiB), and `chunk_size = video_size` when
 * uploading in a single chunk.
 */
export const computeTikTokUploadPlan = (
  videoSize: number,
  preferredChunkBytes = TIKTOK_DEFAULT_CHUNK_BYTES,
): TikTokUploadPlan => {
  if (!Number.isInteger(videoSize) || videoSize <= 0) {
    return {
      chunkSize: 0,
      chunks: [],
      totalChunkCount: 0,
      videoSize: 0,
    };
  }

  const clampedPreferred = Math.max(
    1,
    Math.min(TIKTOK_MAX_CHUNK_BYTES, Math.floor(preferredChunkBytes)),
  );

  let effectiveChunkSize = clampedPreferred;
  if (videoSize > TIKTOK_MAX_CHUNK_BYTES && Math.floor(videoSize / effectiveChunkSize) < 2) {
    effectiveChunkSize = Math.max(TIKTOK_MIN_CHUNK_BYTES, Math.floor(videoSize / 2));
  }

  const rawChunkCount = Math.floor(videoSize / effectiveChunkSize);
  if (rawChunkCount <= 1 && videoSize <= TIKTOK_MAX_CHUNK_BYTES) {
    return {
      chunkSize: videoSize,
      chunks: [{ byteLength: videoSize, firstByte: 0, lastByte: videoSize - 1 }],
      totalChunkCount: 1,
      videoSize,
    };
  }

  const totalChunkCount = Math.min(TIKTOK_MAX_CHUNKS, Math.max(2, rawChunkCount));
  if (rawChunkCount > TIKTOK_MAX_CHUNKS) {
    effectiveChunkSize = Math.floor(videoSize / TIKTOK_MAX_CHUNKS);
  }

  const chunks: readonly TikTokUploadChunk[] = Array.from({ length: totalChunkCount }, (_, idx) => {
    const firstByte = idx * effectiveChunkSize;
    const lastByte =
      idx === totalChunkCount - 1 ? videoSize - 1 : firstByte + effectiveChunkSize - 1;

    return {
      byteLength: lastByte - firstByte + 1,
      firstByte,
      lastByte,
    };
  });

  return {
    chunkSize: effectiveChunkSize,
    chunks,
    totalChunkCount,
    videoSize,
  };
};

const isLocalMediaPath = (rawUrl: string): boolean => {
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith("/")) {
    return true;
  }

  try {
    return new URL(trimmed).pathname.startsWith("/api/media/local/");
  } catch {
    return false;
  }
};

/**
 * Returns `true` when `rawUrl` cannot pass TikTok `PULL_FROM_URL` URL ownership verification
 * (local relative paths, non-HTTPS URLs, presigned S3/R2/GCS URLs, or shared cloud storage hosts).
 */
export const isUnverifiedTikTokPullUrl = (rawUrl: string): boolean => {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || trimmed.startsWith("/")) {
    return true;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return true;
  }

  if (parsed.protocol !== "https:" || parsed.pathname.startsWith("/api/media/local/")) {
    return true;
  }

  const lowerHost = parsed.hostname.toLowerCase();
  if (
    UNVERIFIED_STORAGE_EXACT_HOSTS.has(lowerHost) ||
    UNVERIFIED_STORAGE_HOST_SUFFIXES.some((suffix) => lowerHost.endsWith(suffix))
  ) {
    return true;
  }

  for (const key of parsed.searchParams.keys()) {
    const lowerKey = key.toLowerCase();
    if (PRESIGNED_QUERY_PARAMS.some((param) => lowerKey === param)) {
      return true;
    }
  }

  return false;
};

const matchesVerifiedOrigin = (mediaUrl: string, verifiedOrigin: string): boolean => {
  try {
    const media = new URL(mediaUrl);
    const verified = new URL(verifiedOrigin);
    if (media.origin !== verified.origin) {
      return false;
    }

    const normalizedPrefix = verified.pathname.replace(/\/+$/u, "");
    if (normalizedPrefix.length === 0) {
      return true;
    }

    return media.pathname === normalizedPrefix || media.pathname.startsWith(`${normalizedPrefix}/`);
  } catch {
    return false;
  }
};

/**
 * Decides whether TikTok upload should proactively use `FILE_UPLOAD` before attempting `PULL_FROM_URL`.
 */
export const shouldUseTikTokFileUpload = (
  mediaUrl: string,
  options?: TikTokAdapterOptions,
): boolean => {
  if (options?.uploadMode === "file_upload") {
    return true;
  }

  if (options?.uploadMode === "pull_from_url") {
    return false;
  }

  if (isLocalMediaPath(mediaUrl)) {
    return true;
  }

  if (options?.verifiedPullOrigins !== undefined) {
    if (options.verifiedPullOrigins.length === 0 || isUnverifiedTikTokPullUrl(mediaUrl)) {
      return true;
    }

    return !options.verifiedPullOrigins.some((origin) => matchesVerifiedOrigin(mediaUrl, origin));
  }

  return false;
};

const isTikTokApiErrorCode = (code: string | undefined): code is string =>
  code !== undefined && code.length > 0 && code !== "ok";

const classifyTikTokApiError = (
  code: string,
  message: string | undefined,
  context: string,
): SocialAdapterError => {
  const lowerCode = code.toLowerCase();
  const reason = `TikTok rejected ${context} (${code}): ${message ?? "unknown"}`;

  if (
    lowerCode.includes("token") ||
    lowerCode.includes("unauthorized") ||
    lowerCode.includes("auth") ||
    lowerCode.includes("scope_not_authorized")
  ) {
    return new SocialAdapterError({
      kind: "auth_expired",
      platform: "tiktok",
      reason,
    });
  }

  if (lowerCode.includes("unaudited_client_can_only_post_to_private_accounts")) {
    return new SocialAdapterError({
      kind: "content_rejected",
      platform: "tiktok",
      reason: `UNAUDITED_SELF_ONLY_LOCK: ${reason}`,
    });
  }

  if (lowerCode.includes("user_banned")) {
    return new SocialAdapterError({
      kind: "content_rejected",
      platform: "tiktok",
      reason,
    });
  }

  if (
    lowerCode.includes("rate_limit") ||
    lowerCode.includes("spam_risk") ||
    lowerCode.includes("active_user_cap")
  ) {
    return new SocialAdapterError({
      kind: "rate_limited",
      platform: "tiktok",
      reason,
    });
  }

  return new SocialAdapterError({
    kind: "content_rejected",
    platform: "tiktok",
    reason,
  });
};

const isUrlOwnershipUnverifiedCode = (code: string | undefined, rawText?: string): boolean => {
  if (code !== undefined && code.toLowerCase() === "url_ownership_unverified") {
    return true;
  }

  return rawText !== undefined && rawText.toLowerCase().includes("url_ownership_unverified");
};

const decodeErrorEnvelope = (
  rawText: string,
): Effect.Effect<typeof TikTokErrorEnvelopeJson.Type | null> =>
  Schema.decodeEffect(TikTokErrorEnvelopeJson)(rawText).pipe(Effect.orElseSucceed(() => null));

/**
 * TikTok adapter combining:
 * - TikTok Content Posting API v2 over SSRF-guarded `PublicHttp` + `mediaHttpClient`:
 *   - Mandatory `/v2/post/publish/creator_info/query/` pre-publish check for Direct Post
 *   - Both `FILE_UPLOAD` (binary chunked PUT with `Content-Range`) and `PULL_FROM_URL` (with automatic `url_ownership_unverified` fallback to `FILE_UPLOAD`)
 *   - Direct Post mode (`/v2/post/publish/video/init/`, `video.publish`)
 *   - Draft / Inbox mode (`/v2/post/publish/inbox/video/init/`, `video.upload`)
 *   - Watermark warning when filename/URL indicates cross-platform re-upload
 *   - 5-minute live public-visibility verification (`/v2/post/publish/status/fetch/`) catching private quarantine
 * - `@distilled.cloud/tiktok-business` (`createBusinessComment`) for optional pinned first comment
 */
const TikTokVideoListResponse = Schema.Struct({
  data: Schema.optional(
    Schema.Struct({
      videos: Schema.optional(
        Schema.Array(
          Schema.Struct({
            comment_count: Schema.optional(Schema.Finite),
            create_time: Schema.optional(Schema.Finite),
            id: Schema.String,
            like_count: Schema.optional(Schema.Finite),
            share_count: Schema.optional(Schema.Finite),
            share_url: Schema.optional(Schema.String),
            view_count: Schema.optional(Schema.Finite),
          }),
        ),
      ),
    }),
  ),
});

export const makeTikTokAdapter = (
  publicHttp: PublicHttpShape,
  httpClient: HttpClient.HttpClient,
  options?: TikTokAdapterOptions,
): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const req = yield* HttpClientRequest.post(
      "https://open.tiktokapis.com/v2/video/list/?fields=id,create_time,share_url,view_count,like_count,comment_count,share_count",
    ).pipe(
      HttpClientRequest.setHeader(
        "authorization",
        `Bearer ${Redacted.value(credentials.accessToken)}`,
      ),
      HttpClientRequest.bodyJson({ max_count: Math.min(20, Math.max(1, limit)) }),
      Effect.option,
    );
    if (req._tag === "None") {
      return [];
    }

    const parsed = yield* publicHttp.execute(req.value).pipe(
      Effect.flatMap((res) =>
        res.status >= 200 && res.status < 300
          ? res.json.pipe(Effect.flatMap(Schema.decodeUnknownEffect(TikTokVideoListResponse)))
          : Effect.succeed({ data: { videos: [] } }),
      ),
      Effect.orElseSucceed(() => ({ data: { videos: [] } })),
    );

    const handle = credentials.handle.replace(/^@/, "");

    return (parsed.data?.videos ?? []).map((video) => ({
      clicks: null,
      comments: video.comment_count !== undefined ? Math.trunc(video.comment_count) : null,
      externalPostId: video.id,
      impressions: null,
      likes: video.like_count !== undefined ? Math.trunc(video.like_count) : null,
      permalink: video.share_url ?? `https://www.tiktok.com/@${handle}/video/${video.id}`,
      platform: "tiktok" as const,
      publishedAtIso:
        video.create_time !== undefined
          ? DateTime.formatIso(DateTime.makeUnsafe(video.create_time * 1000))
          : "2026-12-15T00:00:00.000Z",
      reach: null,
      saves: null,
      shares: video.share_count !== undefined ? Math.trunc(video.share_count) : null,
      source: "native" as const,
      views: video.view_count !== undefined ? Math.trunc(video.view_count) : null,
    }));
  }),

  platform: "tiktok",

  publish: Effect.fn(function* (input) {
    const firstVideo = input.media.find((item) => item.mimeType.startsWith("video/"));
    if (firstVideo === undefined) {
      return yield* new SocialAdapterError({
        kind: "media_rejected",
        platform: "tiktok",
        reason: "TikTok requires an MP4 or MOV video asset",
      });
    }

    const tiktokOptions =
      input.targetOptions.platform === "tiktok" ? input.targetOptions : undefined;
    if (tiktokOptions !== undefined) {
      const disclosureIssues = validateTikTokDisclosures(tiktokOptions);
      const firstIssue = disclosureIssues[0];
      if (firstIssue !== undefined) {
        return yield* new SocialAdapterError({
          kind: "content_rejected",
          platform: "tiktok",
          reason: firstIssue.message,
        });
      }
    }

    const mode = tiktokOptions?.deliveryMode === "draftInbox" ? "draftInbox" : "direct";
    const privacyLevel = tiktokOptions?.privacyLevel ?? "PUBLIC_TO_EVERYONE";
    const authHeader = `Bearer ${Redacted.value(input.credentials.accessToken)}`;

    if (mode === "direct" && privacyLevel === "SELF_ONLY" && tiktokOptions?.brandContent === true) {
      return yield* new SocialAdapterError({
        kind: "content_rejected",
        platform: "tiktok",
        reason:
          "TikTok does not allow Branded Content (brand_content_toggle) with SELF_ONLY visibility",
      });
    }

    const warnings: string[] = [];
    if (/watermark|reel|shorts/i.test(firstVideo.url)) {
      warnings.push(
        "Potential cross-platform watermark detected in source video URL; TikTok suppresses watermarked videos.",
      );
    }

    let creatorInfo: typeof TikTokCreatorInfoResponse.Type.data;

    // TikTok Content Posting API audit requires querying creator_info before Direct Post
    // to confirm posting eligibility, allowed privacy_level_options, and interaction restrictions.
    // Draft/Inbox (`/inbox/video/init/`) uses `video.upload` and does not accept post_info.
    if (mode === "direct") {
      const creatorInfoRequest = yield* HttpClientRequest.post(TIKTOK_CREATOR_INFO_URL).pipe(
        HttpClientRequest.setHeader("authorization", authHeader),
        HttpClientRequest.setHeader("content-type", "application/json; charset=UTF-8"),
        HttpClientRequest.bodyJson({}),
        Effect.mapError((err) =>
          Schema.is(SocialAdapterError)(err) ? err : classifyDistilledError("tiktok", String(err)),
        ),
      );

      const creatorInfoResponse = yield* publicHttp
        .execute(creatorInfoRequest)
        .pipe(Effect.mapError((err) => classifyDistilledError("tiktok", String(err))));

      if (creatorInfoResponse.status >= 400) {
        const errorText = yield* creatorInfoResponse.text.pipe(Effect.orElseSucceed(() => ""));
        const decodedError = yield* decodeErrorEnvelope(errorText);
        if (isTikTokApiErrorCode(decodedError?.error?.code)) {
          return yield* classifyTikTokApiError(
            decodedError.error.code,
            decodedError.error.message,
            "creator_info query",
          );
        }

        return yield* classifyDistilledError(
          "tiktok",
          `HTTP ${String(creatorInfoResponse.status)}: ${errorText.slice(0, 300)}`,
        );
      }

      const creatorInfoJson = yield* creatorInfoResponse.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(TikTokCreatorInfoResponse)),
        Effect.mapError((err) =>
          Schema.is(SocialAdapterError)(err) ? err : classifyDistilledError("tiktok", String(err)),
        ),
      );

      if (isTikTokApiErrorCode(creatorInfoJson.error?.code)) {
        return yield* classifyTikTokApiError(
          creatorInfoJson.error.code,
          creatorInfoJson.error.message,
          "creator_info query",
        );
      }

      creatorInfo = creatorInfoJson.data;
      const allowedPrivacyLevels = creatorInfo?.privacy_level_options;
      if (allowedPrivacyLevels !== undefined) {
        if (allowedPrivacyLevels.length === 0) {
          return yield* new SocialAdapterError({
            kind: "content_rejected",
            platform: "tiktok",
            reason:
              "TikTok creator account has no available privacy_level_options for Direct Post right now",
          });
        }

        if (!allowedPrivacyLevels.includes(privacyLevel)) {
          return yield* new SocialAdapterError({
            kind: "content_rejected",
            platform: "tiktok",
            reason: `TikTok creator account does not allow privacy_level "${privacyLevel}" (allowed: ${allowedPrivacyLevels.join(", ")})`,
          });
        }
      }
    }

    const endpoint = mode === "draftInbox" ? TIKTOK_INBOX_INIT_URL : TIKTOK_DIRECT_INIT_URL;

    const disableComment =
      creatorInfo?.comment_disabled === true || tiktokOptions?.disableComment === true;
    const disableDuet = creatorInfo?.duet_disabled === true || tiktokOptions?.disableDuet === true;
    const disableStitch =
      creatorInfo?.stitch_disabled === true || tiktokOptions?.disableStitch === true;

    const directPostInfo = {
      ...(tiktokOptions?.brandContent !== undefined
        ? { brand_content_toggle: tiktokOptions.brandContent }
        : {}),
      ...(tiktokOptions?.brandOrganic !== undefined
        ? { brand_organic_toggle: tiktokOptions.brandOrganic }
        : {}),
      ...(disableComment ? { disable_comment: true } : {}),
      ...(disableDuet ? { disable_duet: true } : {}),
      ...(disableStitch ? { disable_stitch: true } : {}),
      ...(tiktokOptions?.aiGenerated !== undefined ? { is_aigc: tiktokOptions.aiGenerated } : {}),
      privacy_level: privacyLevel,
      title: input.text.slice(0, 2200),
      ...(tiktokOptions?.videoCoverTimestampMs !== undefined
        ? { video_cover_timestamp_ms: tiktokOptions.videoCoverTimestampMs }
        : {}),
    };

    const executeInit = (
      sourceInfo:
        | {
            readonly chunk_size: number;
            readonly source: "FILE_UPLOAD";
            readonly total_chunk_count: number;
            readonly video_size: number;
          }
        | {
            readonly source: "PULL_FROM_URL";
            readonly video_url: string;
          },
      allowUnverifiedFallback: boolean,
    ): Effect.Effect<
      | { readonly _tag: "ok"; readonly publishId: string; readonly uploadUrl: string | undefined }
      | { readonly _tag: "unverified_url" },
      SocialAdapterError
    > =>
      Effect.gen(function* () {
        const bodyPayload =
          mode === "draftInbox"
            ? { source_info: sourceInfo }
            : { post_info: directPostInfo, source_info: sourceInfo };

        const request = yield* HttpClientRequest.post(endpoint).pipe(
          HttpClientRequest.setHeader("authorization", authHeader),
          HttpClientRequest.setHeader("content-type", "application/json; charset=UTF-8"),
          HttpClientRequest.bodyJson(bodyPayload),
          Effect.mapError((err) =>
            Schema.is(SocialAdapterError)(err)
              ? err
              : classifyDistilledError("tiktok", String(err)),
          ),
        );

        const response = yield* publicHttp
          .execute(request)
          .pipe(Effect.mapError((err) => classifyDistilledError("tiktok", String(err))));

        if (response.status >= 400) {
          const errorText = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
          const decodedError = yield* decodeErrorEnvelope(errorText);

          if (
            allowUnverifiedFallback &&
            isUrlOwnershipUnverifiedCode(decodedError?.error?.code, errorText)
          ) {
            return { _tag: "unverified_url" as const };
          }

          if (isTikTokApiErrorCode(decodedError?.error?.code)) {
            return yield* classifyTikTokApiError(
              decodedError.error.code,
              decodedError.error.message,
              "publish",
            );
          }

          return yield* classifyDistilledError(
            "tiktok",
            `HTTP ${String(response.status)}: ${errorText.slice(0, 300)}`,
          );
        }

        const json = yield* response.json.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(TikTokPublishInitResponse)),
          Effect.mapError((err) =>
            Schema.is(SocialAdapterError)(err)
              ? err
              : classifyDistilledError("tiktok", String(err)),
          ),
        );

        if (isTikTokApiErrorCode(json.error?.code)) {
          if (allowUnverifiedFallback && isUrlOwnershipUnverifiedCode(json.error.code)) {
            return { _tag: "unverified_url" as const };
          }

          return yield* classifyTikTokApiError(json.error.code, json.error.message, "publish");
        }

        const publishId = json.data?.publish_id;
        if (publishId === undefined || publishId.length === 0) {
          return yield* new SocialAdapterError({
            kind: "network_error",
            platform: "tiktok",
            reason: "TikTok publish init returned no publish_id",
          });
        }

        return {
          _tag: "ok" as const,
          publishId,
          uploadUrl: json.data?.upload_url,
        };
      });

    const uploadViaFileUpload = (): Effect.Effect<string, SocialAdapterError> =>
      Effect.gen(function* () {
        const videoBytes = yield* fetchMediaBytes(
          httpClient,
          "tiktok",
          firstVideo.url,
          input.workspaceId !== undefined ? { expectedWorkspaceId: input.workspaceId } : undefined,
        );

        const uploadPlan = computeTikTokUploadPlan(
          videoBytes.byteLength,
          options?.preferredChunkBytes,
        );
        if (uploadPlan.totalChunkCount === 0) {
          return yield* new SocialAdapterError({
            kind: "media_rejected",
            platform: "tiktok",
            reason: "TikTok FILE_UPLOAD requires a non-empty video payload",
          });
        }

        const initOutcome = yield* executeInit(
          {
            chunk_size: uploadPlan.chunkSize,
            source: "FILE_UPLOAD",
            total_chunk_count: uploadPlan.totalChunkCount,
            video_size: uploadPlan.videoSize,
          },
          false,
        );

        if (initOutcome._tag !== "ok") {
          return yield* new SocialAdapterError({
            kind: "network_error",
            platform: "tiktok",
            reason: "Unexpected unverified_url outcome during TikTok FILE_UPLOAD",
          });
        }

        const uploadUrl = initOutcome.uploadUrl;
        if (uploadUrl === undefined || uploadUrl.length === 0) {
          return yield* new SocialAdapterError({
            kind: "network_error",
            platform: "tiktok",
            reason: "TikTok FILE_UPLOAD init returned no upload_url",
          });
        }

        // TikTok requires sequential chunk PUTs with exact Content-Range and Content-Length headers.
        yield* Effect.forEach(
          uploadPlan.chunks,
          (chunk) =>
            uploadBinaryPut(
              httpClient,
              "tiktok",
              uploadUrl,
              videoBytes.subarray(chunk.firstByte, chunk.lastByte + 1),
              firstVideo.mimeType,
              {
                "content-length": String(chunk.byteLength),
                "content-range": `bytes ${String(chunk.firstByte)}-${String(chunk.lastByte)}/${String(uploadPlan.videoSize)}`,
              },
            ),
          { concurrency: 1 },
        );

        return initOutcome.publishId;
      });

    let publishId: string;
    if (shouldUseTikTokFileUpload(firstVideo.url, options)) {
      publishId = yield* uploadViaFileUpload();
    } else {
      const pullOutcome = yield* executeInit(
        {
          source: "PULL_FROM_URL",
          video_url: firstVideo.url,
        },
        options?.uploadMode !== "pull_from_url",
      );

      if (pullOutcome._tag === "unverified_url") {
        warnings.push(
          "TikTok rejected PULL_FROM_URL (url_ownership_unverified); uploaded video via FILE_UPLOAD instead.",
        );
        publishId = yield* uploadViaFileUpload();
      } else {
        publishId = pullOutcome.publishId;
      }
    }

    let firstCommentId: string | undefined;
    if (
      mode === "direct" &&
      input.firstComment !== undefined &&
      input.firstComment.trim().length > 0
    ) {
      const ttCreds = TikTokBusinessCredentials.fromAccessToken({
        accessToken: input.credentials.accessToken,
      });

      const commentRes = yield* createBusinessComment({
        business_id: input.credentials.externalAccountId,
        text: input.firstComment.trim(),
        video_id: publishId,
      }).pipe(
        Effect.provide(ttCreds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.option,
      );

      if (commentRes._tag === "Some" && commentRes.value.data?.comment_id !== undefined) {
        firstCommentId = commentRes.value.data.comment_id;
      }
    }

    const handleSlug = input.credentials.handle.replace(/^@/, "");

    return {
      externalPostId: publishId,
      ...(firstCommentId !== undefined ? { firstCommentId } : {}),
      // Direct posts require the 5-minute public visibility check before marking liveVerified=true.
      liveVerified: false,
      mode,
      permalink: `https://www.tiktok.com/@${handleSlug}`,
      platform: "tiktok" as const,
      threadIds: [publishId],
      warnings,
    };
  }),

  verifyLive: Effect.fn(
    function* (credentials, externalPostId) {
      const request = yield* HttpClientRequest.post(TIKTOK_STATUS_FETCH_URL).pipe(
        HttpClientRequest.setHeader(
          "authorization",
          `Bearer ${Redacted.value(credentials.accessToken)}`,
        ),
        HttpClientRequest.setHeader("content-type", "application/json; charset=UTF-8"),
        HttpClientRequest.bodyJson({ publish_id: externalPostId }),
      );

      const response = yield* publicHttp.execute(request);

      if (response.status >= 400) {
        const errorText = yield* response.text.pipe(Effect.orElseSucceed(() => ""));

        return yield* classifyDistilledError(
          "tiktok",
          `HTTP ${String(response.status)}: ${errorText.slice(0, 300)}`,
        );
      }

      const decoded = yield* response.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(TikTokStatusFetchResponse)),
      );

      const status = decoded.data?.status ?? "UNKNOWN";
      const publicIds = decoded.data?.publicaly_available_post_id ?? [];
      const firstPublicId = publicIds[0];
      const publiclyVisible = status === "PUBLISH_COMPLETE" && firstPublicId !== undefined;
      const handleSlug = credentials.handle.replace(/^@/, "");

      return {
        externalPostId,
        ...(firstPublicId !== undefined
          ? { permalink: `https://www.tiktok.com/@${handleSlug}/video/${String(firstPublicId)}` }
          : {}),
        platform: "tiktok" as const,
        publiclyVisible,
        ...(publiclyVisible
          ? {}
          : {
              reason:
                decoded.data?.fail_reason ??
                `TikTok publish status=${status} with ${String(publicIds.length)} publicly visible post id(s) (private/quarantined or still processing)`,
            }),
        verified: status === "PUBLISH_COMPLETE" || status === "SEND_TO_USER_INBOX",
      };
    },
    Effect.mapError((err) =>
      Schema.is(SocialAdapterError)(err) ? err : classifyDistilledError("tiktok", String(err)),
    ),
  ),
});
