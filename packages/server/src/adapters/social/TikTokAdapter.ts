import * as TikTokCredentials from "@distilled.cloud/tiktok/Credentials";
import * as TikTokRetry from "@distilled.cloud/tiktok/Retry";
import {
  fetchPublishStatus,
  initInboxVideoPublish,
  initVideoPublish,
  listVideos,
  queryCreatorInfo,
} from "@distilled.cloud/tiktok/tiktok";
import * as TikTokUpload from "@distilled.cloud/tiktok/Upload";
import { validateTikTokDisclosures } from "@peal/shared/PostText";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import { isHttpClientError } from "effect/http/HttpClientError";
import * as Predicate from "effect/Predicate";
import type * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { PublicHttpShape } from "../../outbound/PublicHttp.ts";
import { stripTrailingSlashes } from "../../shared/ServerHelpers.ts";
import { fetchMediaBytes } from "./MediaFetch.ts";
import type {
  LiveVerificationResult,
  SocialPlatformAdapter,
  VerifyLiveOptions,
} from "./SocialAdapter.ts";
import {
  SocialAdapterError,
  asPrePublishError,
  classifyDistilledError,
  isPreFlightDnsLookupError,
} from "./SocialAdapter.ts";

export const TIKTOK_MIN_CHUNK_BYTES = 5 * 1024 * 1024;
export const TIKTOK_DEFAULT_CHUNK_BYTES = 10 * 1024 * 1024;
export const TIKTOK_MAX_CHUNK_BYTES = 64 * 1024 * 1024;
const TIKTOK_MAX_CHUNKS = 1000;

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

/**
 * Computes TikTok Content Posting API v2 `FILE_UPLOAD` chunk parameters.
 *
 * Per TikTok's official chunking rules:
 * - Videos `< 5 MB` (or `<= preferredChunkBytes`) are uploaded as a single chunk where `chunk_size === video_size`.
 * - Multi-chunk uploads use `5 MB <= chunk_size <= 64 MB`, `total_chunk_count = floor(video_size / chunk_size)`,
 *   and fold trailing remainder bytes into the final chunk (up to `128 MB`), capped at 1,000 chunks.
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

    const normalizedPrefix = stripTrailingSlashes(verified.pathname);
    if (normalizedPrefix.length === 0) {
      return true;
    }

    return media.pathname === normalizedPrefix || media.pathname.startsWith(`${normalizedPrefix}/`);
  } catch {
    return false;
  }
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
 * Decides whether TikTok publishing should start directly with `FILE_UPLOAD` instead of `PULL_FROM_URL`.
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

const toTikTokVideoContentType = (mimeType: string): TikTokUpload.VideoContentType => {
  const normalized = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (
    normalized === "video/mp4" ||
    normalized === "video/quicktime" ||
    normalized === "video/webm"
  ) {
    return normalized;
  }

  return "application/octet-stream";
};

interface TikTokTaggedErrorLike {
  readonly _tag?: string | undefined;
  readonly code?: string | number | undefined;
  readonly message?: string | undefined;
}

const formatTikTokErrorDetail = (err: TikTokTaggedErrorLike): string =>
  err.message ??
  (err.code !== undefined ? String(err.code) : undefined) ??
  err._tag ??
  "unknown error";

const isUrlOwnershipUnverifiedError = (err: TikTokTaggedErrorLike): boolean => {
  if (err._tag === "UrlOwnershipUnverified") {
    return true;
  }
  if (err.code !== undefined && String(err.code).toLowerCase() === "url_ownership_unverified") {
    return true;
  }

  return formatTikTokErrorDetail(err).toLowerCase().includes("url_ownership_unverified");
};

const TIKTOK_AUTH_ERROR_TAGS: ReadonlySet<string> = new Set([
  "AccessTokenInvalid",
  "ClientNotAuthorized",
  "ScopeNotAuthorized",
  "ScopePermissionMissed",
  "TokenRequestFailed",
  "Unauthorized",
]);

const TIKTOK_RATE_LIMIT_TAGS: ReadonlySet<string> = new Set([
  "ReachedActiveUserCap",
  "SpamRiskTooManyPendingShare",
  "SpamRiskTooManyPosts",
  "TooManyRequests",
]);

const TIKTOK_CONTENT_ERROR_TAGS: ReadonlySet<string> = new Set([
  "AppVersionCheckFailed",
  "BadRequest",
  "FileFormatCheckFailed",
  "InvalidFileUpload",
  "PhotoPullFailed",
  "PictureSizeCheckFailed",
  "PrivacyLevelOptionMismatch",
  "SpamRiskUserBannedFromPosting",
  "TiktokApiError",
  "UrlOwnershipUnverified",
  "VideoPullFailed",
]);

const TIKTOK_AUTH_CODE_NEEDLES: readonly string[] = [
  "token",
  "unauthorized",
  "auth",
  "scope_not_authorized",
];

const TIKTOK_RATE_LIMIT_CODE_NEEDLES: readonly string[] = [
  "rate_limit",
  "spam_risk",
  "active_user_cap",
];

const classifyTikTokContentCode = (
  code: string,
): "auth_expired" | "content_rejected" | "rate_limited" => {
  const lowerCode = code.toLowerCase();
  if (TIKTOK_AUTH_CODE_NEEDLES.some((needle) => lowerCode.includes(needle))) {
    return "auth_expired";
  }
  if (TIKTOK_RATE_LIMIT_CODE_NEEDLES.some((needle) => lowerCode.includes(needle))) {
    return "rate_limited";
  }

  return "content_rejected";
};

const mapTikTokSdkError = (
  err: TikTokTaggedErrorLike | SocialAdapterError,
  context: string,
): SocialAdapterError => {
  if (Schema.is(SocialAdapterError)(err)) {
    return err;
  }

  if (isPreFlightDnsLookupError(err) || isHttpClientError(err)) {
    return classifyDistilledError("tiktok", err);
  }

  const tag = err._tag;
  if (tag === undefined) {
    return classifyDistilledError("tiktok", formatTikTokErrorDetail(err));
  }

  const code = err.code !== undefined ? String(err.code) : tag;
  const reason = `TikTok rejected ${context} (${code}): ${formatTikTokErrorDetail(err)}`;

  if (TIKTOK_AUTH_ERROR_TAGS.has(tag)) {
    return new SocialAdapterError({ kind: "auth_expired", platform: "tiktok", reason });
  }
  if (tag === "UnauditedClientCanOnlyPostToPrivateAccounts") {
    return new SocialAdapterError({
      kind: "content_rejected",
      platform: "tiktok",
      reason: `UNAUDITED_SELF_ONLY_LOCK: ${reason}`,
    });
  }
  if (TIKTOK_RATE_LIMIT_TAGS.has(tag)) {
    return new SocialAdapterError({ kind: "rate_limited", platform: "tiktok", reason });
  }
  if (TIKTOK_CONTENT_ERROR_TAGS.has(tag)) {
    return new SocialAdapterError({
      kind: classifyTikTokContentCode(code),
      platform: "tiktok",
      reason,
    });
  }

  return classifyDistilledError("tiktok", formatTikTokErrorDetail(err));
};

const evaluateTikTokLiveVerification = (input: {
  readonly externalPostId: string;
  readonly failReason: string | undefined;
  readonly handleSlug: string;
  readonly options: VerifyLiveOptions | undefined;
  readonly publicIds: readonly (number | string)[];
  readonly status: string;
}): LiveVerificationResult => {
  if (input.status === "PROCESSING_UPLOAD" || input.status === "PROCESSING_DOWNLOAD") {
    return {
      externalPostId: input.externalPostId,
      matchesExpectedVisibility: false,
      pendingProcessing: true,
      platform: "tiktok",
      publiclyVisible: false,
      reason: `TikTok publish is still processing (status=${input.status})`,
      verified: false,
    };
  }

  const firstPublicId = input.publicIds[0];
  const hasPublicId =
    firstPublicId !== undefined &&
    (Predicate.isNumber(firstPublicId) ||
      (Predicate.isString(firstPublicId) && String(firstPublicId).length > 0));
  const publiclyVisible = input.status === "PUBLISH_COMPLETE" && hasPublicId;
  const tiktokOptions =
    input.options?.targetOptions?.platform === "tiktok" ? input.options.targetOptions : undefined;
  const expectedDraftInbox = tiktokOptions?.deliveryMode === "draftInbox";
  const expectedPrivacy = tiktokOptions?.privacyLevel ?? "PUBLIC_TO_EVERYONE";

  let matchesExpectedVisibility = publiclyVisible;
  if (expectedDraftInbox) {
    matchesExpectedVisibility =
      input.status === "SEND_TO_USER_INBOX" || input.status === "PUBLISH_COMPLETE";
  } else if (expectedPrivacy !== "PUBLIC_TO_EVERYONE") {
    matchesExpectedVisibility = input.status === "PUBLISH_COMPLETE";
  }

  return {
    externalPostId: input.externalPostId,
    matchesExpectedVisibility,
    ...(hasPublicId
      ? { permalink: `https://www.tiktok.com/@${input.handleSlug}/video/${String(firstPublicId)}` }
      : {}),
    platform: "tiktok",
    publiclyVisible,
    ...(matchesExpectedVisibility
      ? {}
      : {
          reason:
            input.failReason ??
            `TikTok publish status=${input.status} with ${String(input.publicIds.length)} publicly visible post id(s) (private/quarantined or unexpected visibility)`,
        }),
    verified: input.status === "PUBLISH_COMPLETE" || input.status === "SEND_TO_USER_INBOX",
  };
};

/**
 * TikTok adapter powered by Effect-native `@distilled.cloud/tiktok` (Open API v2) and
 * `@distilled.cloud/tiktok-business`:
 * - Mandatory `queryCreatorInfo` (`/v2/post/publish/creator_info/query/`) pre-publish check for Direct Post
 * - Both `FILE_UPLOAD` (`@distilled.cloud/tiktok/Upload` chunked PUT with `Content-Range`) and `PULL_FROM_URL`
 *   (with automatic `UrlOwnershipUnverified` fallback to `FILE_UPLOAD`)
 * - Direct Post (`initVideoPublish`) and Draft/Inbox (`initInboxVideoPublish`) modes
 * - 5-minute live public-visibility verification (`fetchPublishStatus`) catching private quarantine
 * - Organic video analytics (`listVideos`) with nullable unsupported metrics
 * - Strict TikTok Content Posting API UX & disclosure enforcement
 */
export interface TikTokCreatorInfoSummary {
  readonly canPost: boolean;
  readonly cannotPostReason?: string | null;
  readonly commentDisabled: boolean;
  readonly creatorNickname: string | null;
  readonly creatorUsername: string | null;
  readonly duetDisabled: boolean;
  readonly maxVideoPostDurationSec: number | null;
  readonly privacyLevelOptions: readonly string[];
  readonly stitchDisabled: boolean;
}

export const TIKTOK_CREATOR_CANNOT_POST_MESSAGES = {
  reached_active_user_cap:
    "TikTok's active user posting limit has been reached for this creator account. Please try again later.",
  spam_risk_too_many_posts:
    "This TikTok creator account has reached TikTok's daily posting limit and cannot Direct Post right now.",
  spam_risk_user_banned_from_posting:
    "This TikTok creator account is currently restricted from posting on TikTok.",
} as const satisfies Readonly<Record<string, string>>;

const matchTikTokCreatorCannotPostReason = (err: TikTokTaggedErrorLike): string | null => {
  const detail = formatTikTokErrorDetail(err).toLowerCase();
  const tag = (err._tag ?? "").toLowerCase();

  for (const [code, message] of Object.entries(TIKTOK_CREATOR_CANNOT_POST_MESSAGES)) {
    if (detail.includes(code) || tag.includes(code)) {
      return message;
    }
  }

  return null;
};

/**
 * Queries TikTok Content Posting API `/v2/post/publish/creator_info/query/` so the Composer UI
 * can render creator nickname, allowed privacy levels, disabled interaction toggles, max video
 * duration, and posting eligibility before the user schedules a Direct Post.
 *
 * Maps TikTok posting-limit errors (`spam_risk_too_many_posts`, `reached_active_user_cap`,
 * `spam_risk_user_banned_from_posting`) into `{ canPost: false, cannotPostReason }` so the
 * Composer stops and informs the creator immediately per TikTok's Content Sharing UX Guidelines.
 */
export const queryTikTokCreatorInfo = (
  httpClient: HttpClient.HttpClient,
  accessToken: Redacted.Redacted<string>,
): Effect.Effect<TikTokCreatorInfoSummary, SocialAdapterError> =>
  Effect.gen(function* () {
    const ttCreds = TikTokCredentials.fromAccessToken({ accessToken });
    const res = yield* queryCreatorInfo({}).pipe(
      TikTokRetry.none,
      Effect.provide(ttCreds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.result,
    );

    if (Result.isFailure(res)) {
      const cannotPostReason = matchTikTokCreatorCannotPostReason(res.failure);
      if (cannotPostReason !== null) {
        return {
          canPost: false,
          cannotPostReason,
          commentDisabled: true,
          creatorNickname: null,
          creatorUsername: null,
          duetDisabled: true,
          maxVideoPostDurationSec: null,
          privacyLevelOptions: [],
          stitchDisabled: true,
        };
      }

      return yield* asPrePublishError(mapTikTokSdkError(res.failure, "creator_info query"));
    }

    const data = res.success.data;
    const privacyLevelOptions = data?.privacy_level_options ?? [];
    const canPost = privacyLevelOptions.length > 0;

    return {
      canPost,
      cannotPostReason: canPost
        ? null
        : "TikTok did not return any allowed privacy options for this creator account right now.",
      commentDisabled: data?.comment_disabled === true,
      creatorNickname: data?.creator_nickname ?? null,
      creatorUsername: data?.creator_username ?? null,
      duetDisabled: data?.duet_disabled === true,
      maxVideoPostDurationSec: data?.max_video_post_duration_sec ?? null,
      privacyLevelOptions: [...privacyLevelOptions],
      stitchDisabled: data?.stitch_disabled === true,
    };
  });

export const makeTikTokAdapter = (
  publicHttp: PublicHttpShape,
  httpClient: HttpClient.HttpClient,
  options?: TikTokAdapterOptions,
): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const ttCreds = TikTokCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const parsed = yield* listVideos({
      fields: "id,create_time,share_url,view_count,like_count,comment_count,share_count",
      max_count: Math.min(20, Math.max(1, limit)),
    }).pipe(
      TikTokRetry.none,
      Effect.provide(ttCreds),
      Effect.provideService(HttpClient.HttpClient, publicHttp.client),
      Effect.orElseSucceed(() => ({ data: { videos: [] } })),
    );

    const handle = credentials.handle.replace(/^@/, "");
    const nowMs = yield* Clock.currentTimeMillis;
    const fallbackPublishedAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

    return (parsed.data?.videos ?? []).flatMap((video) => {
      const id = video.id;
      if (id === undefined || id.length === 0) {
        return [];
      }

      return [
        {
          clicks: null,
          comments: video.comment_count !== undefined ? Math.trunc(video.comment_count) : null,
          externalPostId: id,
          impressions: null,
          likes: video.like_count !== undefined ? Math.trunc(video.like_count) : null,
          permalink: video.share_url ?? `https://www.tiktok.com/@${handle}/video/${id}`,
          platform: "tiktok" as const,
          publishedAtIso:
            video.create_time !== undefined
              ? DateTime.formatIso(DateTime.makeUnsafe(video.create_time * 1000))
              : fallbackPublishedAtIso,
          reach: null,
          saves: null,
          shares: video.share_count !== undefined ? Math.trunc(video.share_count) : null,
          source: "native" as const,
          views: video.view_count !== undefined ? Math.trunc(video.view_count) : null,
        },
      ];
    });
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
    const privacyLevel = tiktokOptions?.privacyLevel;

    if (mode === "direct" && privacyLevel === undefined) {
      return yield* new SocialAdapterError({
        kind: "content_rejected",
        platform: "tiktok",
        reason:
          "TikTok Direct Post requires an explicit privacyLevel selection (TikTok UX Guidelines forbid pre-selecting a default audience).",
      });
    }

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

    const ttCreds = TikTokCredentials.fromAccessToken({
      accessToken: input.credentials.accessToken,
    });

    let creatorInfo:
      | {
          readonly comment_disabled?: boolean | undefined;
          readonly duet_disabled?: boolean | undefined;
          readonly max_video_post_duration_sec?: number | undefined;
          readonly privacy_level_options?: readonly string[] | undefined;
          readonly stitch_disabled?: boolean | undefined;
        }
      | undefined;

    // TikTok Content Posting API audit requires querying creator_info before Direct Post
    // to confirm posting eligibility, allowed privacy_level_options, max duration, and interaction restrictions.
    // Draft/Inbox (`/inbox/video/init/`) uses `video.upload` and does not accept post_info.
    if (mode === "direct" && privacyLevel !== undefined) {
      const creatorInfoRes = yield* queryCreatorInfo({}).pipe(
        TikTokRetry.none,
        Effect.provide(ttCreds),
        Effect.provideService(HttpClient.HttpClient, publicHttp.client),
        Effect.mapError((err) => asPrePublishError(mapTikTokSdkError(err, "creator_info query"))),
      );

      creatorInfo = creatorInfoRes.data;
      const maxDurationSec = creatorInfo?.max_video_post_duration_sec;
      if (
        maxDurationSec !== undefined &&
        maxDurationSec > 0 &&
        firstVideo.durationMs !== undefined &&
        firstVideo.durationMs > maxDurationSec * 1000
      ) {
        return yield* new SocialAdapterError({
          kind: "media_rejected",
          platform: "tiktok",
          reason: `Video duration (${String(Math.ceil(firstVideo.durationMs / 1000))}s) exceeds TikTok creator limit of ${String(maxDurationSec)}s`,
        });
      }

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
            reason: `TikTok creator does not permit privacy_level "${privacyLevel}" (allowed: ${allowedPrivacyLevels.join(", ")})`,
          });
        }
      }
    }

    const directPostInfo = {
      brand_content_toggle: tiktokOptions?.brandContent ?? false,
      brand_organic_toggle: tiktokOptions?.brandOrganic ?? false,
      // TikTok Content Posting API UX Guidelines Point 2: interaction toggles must be OFF by default.
      disable_comment:
        creatorInfo?.comment_disabled === true ? true : (tiktokOptions?.disableComment ?? true),
      disable_duet:
        creatorInfo?.duet_disabled === true ? true : (tiktokOptions?.disableDuet ?? true),
      disable_stitch:
        creatorInfo?.stitch_disabled === true ? true : (tiktokOptions?.disableStitch ?? true),
      ...(tiktokOptions?.aiGenerated !== undefined ? { is_aigc: tiktokOptions.aiGenerated } : {}),
      privacy_level: privacyLevel ?? "SELF_ONLY",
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
      | {
          readonly _tag: "ok";
          readonly publishId: string;
          readonly uploadUrl: string | undefined;
        }
      | { readonly _tag: "unverified_url" },
      SocialAdapterError
    > =>
      Effect.gen(function* () {
        const isFileUploadInit = sourceInfo.source === "FILE_UPLOAD";
        const initCall =
          mode === "draftInbox"
            ? initInboxVideoPublish({ source_info: sourceInfo })
            : initVideoPublish({ post_info: directPostInfo, source_info: sourceInfo });

        const outcome = yield* initCall.pipe(
          TikTokRetry.none,
          Effect.provide(ttCreds),
          Effect.provideService(HttpClient.HttpClient, publicHttp.client),
          Effect.map((res) => ({
            _tag: "ok" as const,
            publishId: res.data?.publish_id,
            uploadUrl: res.data?.upload_url,
          })),
          Effect.catch((err) => {
            if (allowUnverifiedFallback && isUrlOwnershipUnverifiedError(err)) {
              return Effect.succeed({ _tag: "unverified_url" as const });
            }

            const mapped = mapTikTokSdkError(err, "publish");
            return Effect.fail(isFileUploadInit ? asPrePublishError(mapped) : mapped);
          }),
        );

        if (outcome._tag === "unverified_url") {
          return outcome;
        }

        if (outcome.publishId === undefined || outcome.publishId.length === 0) {
          return yield* new SocialAdapterError({
            kind: isFileUploadInit ? "pre_publish_error" : "network_error",
            platform: "tiktok",
            reason: "TikTok publish init returned no publish_id",
          });
        }

        return {
          _tag: "ok" as const,
          publishId: outcome.publishId,
          uploadUrl: outcome.uploadUrl,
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
            kind: "pre_publish_error",
            platform: "tiktok",
            reason: "Unexpected unverified_url outcome during TikTok FILE_UPLOAD",
          });
        }

        const uploadUrl = initOutcome.uploadUrl;
        if (uploadUrl === undefined || uploadUrl.length === 0) {
          return yield* new SocialAdapterError({
            kind: "pre_publish_error",
            platform: "tiktok",
            reason: "TikTok FILE_UPLOAD init returned no upload_url",
          });
        }

        const contentType = toTikTokVideoContentType(firstVideo.mimeType);
        const lastChunkIndex = uploadPlan.chunks.length - 1;

        // TikTok requires sequential chunk PUTs with exact Content-Range and Content-Length headers.
        // Non-final chunks cannot complete the video on TikTok, so their transport/5xx errors are
        // safely retryable `pre_publish_error`; only the final chunk stays ambiguous `network_error`.
        yield* Effect.forEach(
          uploadPlan.chunks,
          (chunk, chunkIndex) =>
            TikTokUpload.uploadVideoChunk({
              contentType,
              data: videoBytes.subarray(chunk.firstByte, chunk.lastByte + 1),
              rangeStart: chunk.firstByte,
              totalSize: uploadPlan.videoSize,
              uploadUrl,
            }).pipe(
              Effect.provideService(HttpClient.HttpClient, httpClient),
              Effect.mapError((err) => {
                const mapped = mapTikTokSdkError(err, "FILE_UPLOAD chunk");
                return chunkIndex < lastChunkIndex ? asPrePublishError(mapped) : mapped;
              }),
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

    const handleSlug = input.credentials.handle.replace(/^@/, "");

    return {
      externalPostId: publishId,
      // Direct posts require the 5-minute public visibility check before marking liveVerified=true.
      liveVerified: false,
      mode,
      permalink: `https://www.tiktok.com/@${handleSlug}`,
      platform: "tiktok" as const,
      threadIds: [publishId],
      warnings,
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId, options) {
    const ttCreds = TikTokCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const decoded = yield* fetchPublishStatus({
      publish_id: externalPostId,
    }).pipe(
      TikTokRetry.none,
      Effect.provide(ttCreds),
      Effect.provideService(HttpClient.HttpClient, publicHttp.client),
      Effect.mapError((err) => mapTikTokSdkError(err, "status fetch")),
    );

    return evaluateTikTokLiveVerification({
      externalPostId,
      failReason: decoded.data?.fail_reason,
      handleSlug: credentials.handle.replace(/^@/, ""),
      options,
      publicIds: decoded.data?.publicaly_available_post_id ?? [],
      status: decoded.data?.status ?? "UNKNOWN",
    });
  }),
});
