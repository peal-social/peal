import * as XCredentials from "@distilled.cloud/x/Credentials";
import * as XRetry from "@distilled.cloud/x/Retry";
import {
  appendMediaUpload,
  createMediaMetadata,
  createPosts,
  finalizeMediaUpload,
  getMediaUploadStatus,
  getPostsById,
  getUsersPosts,
  initializeMediaUpload,
  uploadMedia,
} from "@distilled.cloud/x/x";
import { xLinksIn } from "@peal/shared/XLinks";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import { bytesToBase64, fetchMediaBytes } from "./MediaFetch.ts";
import type {
  PollStepResult,
  PublishPostInput,
  SocialMediaAttachment,
  SocialPlatformAdapter,
} from "./SocialAdapter.ts";
import {
  SocialAdapterError,
  classifyDistilledError,
  pollUntilReady,
  requireValidOptions,
  runDistilled,
  runPrePublishDistilled,
} from "./SocialAdapter.ts";

const X_CHUNK_BYTES = 2 * 1024 * 1024;
const X_DIRECT_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;

/**
 * The request fields of a post's X options. Every post of a thread carries the disclosures, since
 * each can be read on its own. The first one decides who may reply and which community it is in.
 */
const xPostFields = (targetOptions: PublishPostInput["targetOptions"]) => {
  if (targetOptions.platform !== "x") {
    return { conversation: {}, disclosures: {} };
  }

  return {
    conversation: {
      ...(targetOptions.communityId !== undefined
        ? { community_id: targetOptions.communityId }
        : {}),
      ...(targetOptions.replySettings !== undefined
        ? { reply_settings: targetOptions.replySettings }
        : {}),
      ...(targetOptions.shareWithFollowers !== undefined
        ? { share_with_followers: targetOptions.shareWithFollowers }
        : {}),
    },
    disclosures: {
      ...(targetOptions.madeWithAi !== undefined ? { made_with_ai: targetOptions.madeWithAi } : {}),
      ...(targetOptions.paidPartnership !== undefined
        ? { paid_partnership: targetOptions.paidPartnership }
        : {}),
    },
  };
};

/**
 * X adapter powered by `@distilled.cloud/x`:
 * - Multi-tweet threads & self-replies (`reply.in_reply_to_tweet_id`)
 * - Binary media uploads (direct `uploadMedia` for images <= 5 MiB; chunked `initializeMediaUpload` -> `appendMediaUpload` -> `finalizeMediaUpload` for videos) + alt-text (`createMediaMetadata`)
 * - Mandatory `$0.20` link-post cost guardrail check before hitting X API
 * - Live tweet lookup verification (`getPostsById`)
 * - Opt-in native tweet analytics via `getUsersPosts` (`xAnalyticsOptIn === true` required; 0 HTTP calls when opted out)
 */
export const makeXAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20, options) {
    // X analytics reads remain strictly opt-in to protect customers from unexpected X API read billing.
    if (options?.xAnalyticsOptIn !== true) {
      return [];
    }

    const credentialsLayer = XCredentials.fromBearerToken({
      bearerToken: credentials.accessToken,
    });
    const maxResults = Math.min(100, Math.max(5, Math.trunc(limit)));
    const response = yield* getUsersPosts({
      id: credentials.externalAccountId,
      max_results: maxResults,
      tweet_fields: ["created_at", "public_metrics"],
    }).pipe(
      Effect.provide(credentialsLayer),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((error) => classifyDistilledError("x", String(error))),
    );

    const handleSlug = credentials.handle.replace(/^@/, "");
    const nowMs = yield* Clock.currentTimeMillis;
    const fallbackPublishedAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

    return (response.data ?? []).map((tweet) => {
      const metrics = tweet.public_metrics;
      const shares =
        metrics !== undefined &&
        (metrics.retweet_count !== undefined || metrics.quote_count !== undefined)
          ? (metrics.retweet_count ?? 0) + (metrics.quote_count ?? 0)
          : null;

      return {
        clicks: null,
        comments: metrics?.reply_count ?? null,
        externalPostId: tweet.id,
        impressions: metrics?.impression_count ?? null,
        likes: metrics?.like_count ?? null,
        permalink: `https://x.com/${handleSlug}/status/${tweet.id}`,
        platform: "x" as const,
        publishedAtIso: tweet.created_at ?? fallbackPublishedAtIso,
        reach: null,
        saves: metrics?.bookmark_count ?? null,
        shares,
        source: "native" as const,
        views: null,
      };
    });
  }),

  platform: "x",

  publish: Effect.fn(function* (input) {
    const nonEmptySegments = [
      input.text,
      ...(input.threadParts ?? []),
      ...(input.firstComment !== undefined && input.firstComment.trim().length > 0
        ? [input.firstComment.trim()]
        : []),
    ].filter((segment) => segment.trim().length > 0);
    let allSegments = nonEmptySegments;
    if (Array.isReadonlyArrayEmpty(allSegments) && Array.isReadonlyArrayNonEmpty(input.media)) {
      allSegments = [""];
    }

    if (Array.isReadonlyArrayEmpty(allSegments)) {
      return yield* new SocialAdapterError({
        kind: "content_rejected",
        platform: "x",
        reason: "Cannot publish an empty X post",
      });
    }

    const linkPostCount = allSegments.filter((segment) => xLinksIn(segment).length > 0).length;
    if (linkPostCount > 0 && input.blockXLinkPosts === true) {
      return yield* new SocialAdapterError({
        kind: "content_rejected",
        platform: "x",
        reason: `X link posts ($0.20/post) are blocked on Peal Cloud (${String(linkPostCount)} segment(s) contain URLs). Remove outbound links from X copy/replies, connect your own X App (BYO App), or self-host Peal.`,
      });
    }

    // When `blockXLinkPosts === false` (self-hosted or BYO X App), allow link posts without
    // requiring a separate Cloud guardrail approval flag.
    if (
      linkPostCount > 0 &&
      input.blockXLinkPosts !== false &&
      input.xLinkGuardrailApproved !== true
    ) {
      return yield* new SocialAdapterError({
        kind: "content_rejected",
        platform: "x",
        reason: `X link-post cost guardrail: ${String(linkPostCount)} post(s) contain URLs ($0.20/link post) and require workspace guardrail approval`,
      });
    }

    yield* requireValidOptions(input);
    const { conversation, disclosures } = xPostFields(input.targetOptions);

    const credentials = XCredentials.fromBearerToken({
      bearerToken: input.credentials.accessToken,
    });

    const uploadAsset = (asset: SocialMediaAttachment) =>
      Effect.gen(function* () {
        const bytes = yield* fetchMediaBytes(
          httpClient,
          "x",
          asset.url,
          input.workspaceId !== undefined ? { expectedWorkspaceId: input.workspaceId } : undefined,
        );
        const isVideo = asset.mimeType.startsWith("video/");
        const isGif = asset.mimeType === "image/gif";
        let mediaCategory: "tweet_gif" | "tweet_image" | "tweet_video" = "tweet_image";
        if (isVideo) {
          mediaCategory = "tweet_video";
        } else if (isGif) {
          mediaCategory = "tweet_gif";
        }
        let mediaId: string | undefined;

        if (!isVideo && bytes.byteLength <= X_DIRECT_UPLOAD_MAX_BYTES) {
          const uploaded = yield* runPrePublishDistilled(
            "x",
            credentials,
            httpClient,
            uploadMedia({
              media: bytesToBase64(bytes),
              media_category: mediaCategory,
            }),
          );

          mediaId = uploaded.data?.id;
        } else {
          const init = yield* runPrePublishDistilled(
            "x",
            credentials,
            httpClient,
            initializeMediaUpload({
              media_category: mediaCategory,
              media_type: asset.mimeType,
              total_bytes: bytes.byteLength,
            }),
          );

          const uploadId = init.data?.id;
          if (uploadId === undefined || uploadId.length === 0) {
            return yield* new SocialAdapterError({
              kind: "media_rejected",
              platform: "x",
              reason: "X initializeMediaUpload returned no upload id",
            });
          }

          let segmentIndex = 0;
          for (let offset = 0; offset < bytes.byteLength; offset += X_CHUNK_BYTES) {
            const chunk = bytes.subarray(offset, offset + X_CHUNK_BYTES);
            yield* runPrePublishDistilled(
              "x",
              credentials,
              httpClient,
              appendMediaUpload({
                id: uploadId,
                media: bytesToBase64(chunk),
                segment_index: segmentIndex,
              }),
            );
            segmentIndex += 1;
          }

          const finalized = yield* runPrePublishDistilled(
            "x",
            credentials,
            httpClient,
            finalizeMediaUpload({ id: uploadId }),
          );

          mediaId = finalized.data?.id ?? uploadId;
          const resolvedMediaId = mediaId;
          const initialProcessingInfo = finalized.data?.processing_info;

          // Async video/GIF transcoding on X: poll STATUS until succeeded or failed (never fall through on exhaustion).
          if (initialProcessingInfo !== undefined && resolvedMediaId.length > 0) {
            yield* pollUntilReady<undefined>({
              label: `X media transcoding for upload ${resolvedMediaId}`,
              maxAttempts: 15,
              platform: "x",
              poll: (attempt) =>
                (attempt === 0
                  ? Effect.succeed(finalized.data)
                  : runPrePublishDistilled(
                      "x",
                      credentials,
                      httpClient,
                      getMediaUploadStatus({
                        command: "STATUS",
                        media_id: resolvedMediaId,
                      }),
                    ).pipe(Effect.map((statusRes) => statusRes.data))
                ).pipe(
                  Effect.flatMap(
                    (data): Effect.Effect<PollStepResult<undefined>, SocialAdapterError> => {
                      if (data === undefined) {
                        return Effect.succeed({ _tag: "pending" });
                      }
                      const processingInfo = data.processing_info;
                      if (processingInfo === undefined) {
                        return data.id.length > 0
                          ? Effect.succeed({ _tag: "done", value: undefined })
                          : Effect.succeed({ _tag: "pending" });
                      }
                      if (processingInfo.state === "succeeded") {
                        return Effect.succeed({ _tag: "done", value: undefined });
                      }
                      if (processingInfo.state === "failed") {
                        return Effect.fail(
                          new SocialAdapterError({
                            kind: "media_rejected",
                            platform: "x",
                            reason: `X media transcoding failed for upload ${resolvedMediaId}`,
                          }),
                        );
                      }

                      const delayMs = Math.min(
                        3000,
                        Math.max(250, (processingInfo.check_after_secs ?? 2) * 1000),
                      );
                      return Effect.succeed({ _tag: "pending", delayMs });
                    },
                  ),
                ),
            });
          }
        }

        if (mediaId === undefined || mediaId.length === 0) {
          return yield* new SocialAdapterError({
            kind: "media_rejected",
            platform: "x",
            reason: "X media upload returned no media id",
          });
        }

        if (asset.altText !== undefined && asset.altText.trim().length > 0) {
          yield* runDistilled(
            "x",
            credentials,
            httpClient,
            createMediaMetadata({
              id: mediaId,
              metadata: { alt_text: { text: asset.altText.trim().slice(0, 1000) } },
            }),
          ).pipe(Effect.ignore);
        }

        return mediaId;
      });

    const uploadedMediaIds =
      input.media.length > 0
        ? yield* Effect.forEach(input.media.slice(0, 4), uploadAsset, { concurrency: 2 })
        : [];

    const threadIds: string[] = [];
    const warnings: string[] =
      linkPostCount > 0 && input.blockXLinkPosts !== false
        ? [`Billed ${String(linkPostCount)} X link post(s) under configured monthly cap.`]
        : [];
    let previousId: string | undefined;

    for (const [index, segment] of allSegments.entries()) {
      const responseExit = yield* runDistilled(
        "x",
        credentials,
        httpClient,
        createPosts({
          ...disclosures,
          ...(index === 0 ? conversation : {}),
          ...(index === 0 && uploadedMediaIds.length > 0
            ? { media: { media_ids: uploadedMediaIds } }
            : {}),
          ...(previousId !== undefined ? { reply: { in_reply_to_tweet_id: previousId } } : {}),
          text: segment,
        }).pipe(XRetry.none),
      ).pipe(Effect.result);

      if (responseExit._tag === "Failure") {
        // Mid-thread failure safety: once the root post is live, return partial success with a
        // warning instead of failing the target and double-posting the root on retry.
        if (Array.isReadonlyArrayNonEmpty(threadIds)) {
          warnings.push(
            `Root post published to X, but reply #${String(index + 1)} failed: ${responseExit.failure.reason}`,
          );
          break;
        }

        return yield* responseExit.failure;
      }

      const postId = responseExit.success.data?.id;
      if (postId === undefined || postId.length === 0) {
        if (Array.isReadonlyArrayNonEmpty(threadIds)) {
          warnings.push(
            `Root post published to X, but reply #${String(index + 1)} returned no post id.`,
          );
          break;
        }

        return yield* new SocialAdapterError({
          kind: "network_error",
          platform: "x",
          reason: "X createPosts returned no post id",
        });
      }

      threadIds.push(postId);
      previousId = postId;
    }

    const rootId = threadIds[0];
    if (rootId === undefined) {
      return yield* new SocialAdapterError({
        kind: "content_rejected",
        platform: "x",
        reason: "Cannot publish an empty X post",
      });
    }

    const handleSlug = input.credentials.handle.replace(/^@/, "");

    return {
      externalPostId: rootId,
      ...(threadIds.length > 1 ? { firstCommentId: threadIds[1] } : {}),
      liveVerified: true,
      mode: "direct" as const,
      permalink: `https://x.com/${handleSlug}/status/${rootId}`,
      platform: "x" as const,
      threadIds,
      warnings,
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId) {
    const credentialsLayer = XCredentials.fromBearerToken({
      bearerToken: credentials.accessToken,
    });

    const response = yield* runDistilled(
      "x",
      credentialsLayer,
      httpClient,
      getPostsById({ id: externalPostId }),
    );

    const foundId = response.data?.id;
    const handleSlug = credentials.handle.replace(/^@/, "");

    return {
      externalPostId,
      permalink: `https://x.com/${handleSlug}/status/${externalPostId}`,
      platform: "x" as const,
      publiclyVisible: foundId === externalPostId,
      verified: foundId === externalPostId,
    };
  }),
});
