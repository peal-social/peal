import * as TikTokBusinessCredentials from "@distilled.cloud/tiktok-business/Credentials";
import { createBusinessComment } from "@distilled.cloud/tiktok-business/tiktok-business";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { PublicHttpShape } from "../../outbound/PublicHttp.ts";
import type { SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, classifyDistilledError } from "./SocialAdapter.ts";

const TikTokPublishInitResponse = Schema.Struct({
  data: Schema.optional(
    Schema.Struct({
      publish_id: Schema.optional(Schema.String),
    }),
  ),
  error: Schema.optional(
    Schema.Struct({
      code: Schema.optional(Schema.String),
      message: Schema.optional(Schema.String),
    }),
  ),
});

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
 * TikTok adapter combining:
 * - TikTok Content Posting API v2 over SSRF-guarded `PublicHttp`:
 *   - Direct Post mode (`/v2/post/publish/video/init/`)
 *   - Draft / Inbox mode (`/v2/post/publish/inbox/video/init/`) for unverified apps or audio-swap workflows
 *   - Watermark warning when filename/URL indicates cross-platform re-upload
 *   - 5-minute live public-visibility verification (`/v2/post/publish/status/fetch/`) catching private quarantine
 * - `@distilled.cloud/tiktok-business` (`createBusinessComment`) for optional pinned first comment
 */
export const makeTikTokAdapter = (
  publicHttp: PublicHttpShape,
  httpClient: HttpClient.HttpClient,
): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* () {
    return [];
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

    const mode =
      input.targetOptions.platform === "tiktok" && input.targetOptions.deliveryMode === "draftInbox"
        ? "draftInbox"
        : "direct";

    const privacyLevel =
      input.targetOptions.platform === "tiktok"
        ? (input.targetOptions.privacyLevel ?? "PUBLIC_TO_EVERYONE")
        : "PUBLIC_TO_EVERYONE";

    const warnings: string[] = [];
    if (/watermark|reel|shorts/i.test(firstVideo.url)) {
      warnings.push(
        "Potential cross-platform watermark detected in source video URL; TikTok suppresses watermarked videos.",
      );
    }

    const endpoint =
      mode === "draftInbox"
        ? "https://open.tiktokapis.com/v2/post/publish/inbox/video/init/"
        : "https://open.tiktokapis.com/v2/post/publish/video/init/";

    const bodyPayload =
      mode === "draftInbox"
        ? {
            source_info: {
              source: "PULL_FROM_URL",
              video_url: firstVideo.url,
            },
          }
        : {
            post_info: {
              privacy_level: privacyLevel,
              title: input.text.slice(0, 2200),
            },
            source_info: {
              source: "PULL_FROM_URL",
              video_url: firstVideo.url,
            },
          };

    const request = yield* HttpClientRequest.post(endpoint).pipe(
      HttpClientRequest.setHeader(
        "authorization",
        `Bearer ${Redacted.value(input.credentials.accessToken)}`,
      ),
      HttpClientRequest.bodyJson(bodyPayload),
      Effect.mapError((err) =>
        Schema.is(SocialAdapterError)(err) ? err : classifyDistilledError("tiktok", String(err)),
      ),
    );

    const response = yield* publicHttp
      .execute(request)
      .pipe(Effect.mapError((err) => classifyDistilledError("tiktok", String(err))));

    if (response.status >= 400) {
      const errorText = yield* response.text.pipe(Effect.orElseSucceed(() => ""));

      return yield* classifyDistilledError(
        "tiktok",
        `HTTP ${String(response.status)}: ${errorText.slice(0, 300)}`,
      );
    }

    const json = yield* response.json.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(TikTokPublishInitResponse)),
      Effect.mapError((err) =>
        Schema.is(SocialAdapterError)(err) ? err : classifyDistilledError("tiktok", String(err)),
      ),
    );

    if (json.error?.code !== undefined && json.error.code !== "ok" && json.error.code.length > 0) {
      const lowerCode = json.error.code.toLowerCase();
      const message = `TikTok rejected publish (${json.error.code}): ${json.error.message ?? "unknown"}`;

      if (
        lowerCode.includes("token") ||
        lowerCode.includes("unauthorized") ||
        lowerCode.includes("auth")
      ) {
        return yield* new SocialAdapterError({
          kind: "auth_expired",
          platform: "tiktok",
          reason: message,
        });
      }

      if (lowerCode.includes("rate_limit") || lowerCode.includes("spam_risk")) {
        return yield* new SocialAdapterError({
          kind: "rate_limited",
          platform: "tiktok",
          reason: message,
        });
      }

      return yield* new SocialAdapterError({
        kind: "content_rejected",
        platform: "tiktok",
        reason: message,
      });
    }

    const publishId = json.data?.publish_id;
    if (publishId === undefined || publishId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "network_error",
        platform: "tiktok",
        reason: "TikTok publish init returned no publish_id",
      });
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
      const request = yield* HttpClientRequest.post(
        "https://open.tiktokapis.com/v2/post/publish/status/fetch/",
      ).pipe(
        HttpClientRequest.setHeader(
          "authorization",
          `Bearer ${Redacted.value(credentials.accessToken)}`,
        ),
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
