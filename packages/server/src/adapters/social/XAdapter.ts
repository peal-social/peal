import * as XCredentials from "@distilled.cloud/x/Credentials";
import {
  appendMediaUpload,
  createMediaMetadata,
  createPosts,
  finalizeMediaUpload,
  getMediaUploadStatus,
  getPostsById,
  initializeMediaUpload,
  uploadMedia,
} from "@distilled.cloud/x/x";
import { xLinksIn } from "@peal/shared/XLinks";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import { bytesToBase64, fetchMediaBytes } from "./MediaFetch.ts";
import type { SocialMediaAttachment, SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, makeDistilledRunner, pollUntilReady } from "./SocialAdapter.ts";

const X_CHUNK_BYTES = 2 * 1024 * 1024;
const X_DIRECT_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;

/**
 * X adapter powered by `@distilled.cloud/x`:
 * - Multi-tweet threads & self-replies (`reply.in_reply_to_tweet_id`)
 * - Binary media uploads (direct `uploadMedia` for images <= 5 MiB; chunked `initializeMediaUpload` -> `appendMediaUpload` -> `finalizeMediaUpload` for videos) + alt-text (`createMediaMetadata`)
 * - Mandatory `$0.20` link-post cost guardrail check before hitting X API
 * - Live tweet lookup verification (`getPostsById`)
 */
export const makeXAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* () {
    // X analytics reads remain opt-in to protect customers from unexpected X API read billing.
    return [];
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
    if (allSegments.length === 0 && input.media.length > 0) {
      allSegments = [""];
    }

    if (allSegments.length === 0) {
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

    const run = makeDistilledRunner(
      "x",
      httpClient,
      XCredentials.fromBearerToken({ bearerToken: input.credentials.accessToken }),
    );
    const fetchOpts =
      input.workspaceId !== undefined ? { expectedWorkspaceId: input.workspaceId } : undefined;

    const uploadAsset = (asset: SocialMediaAttachment) =>
      Effect.gen(function* () {
        const bytes = yield* fetchMediaBytes(httpClient, "x", asset.url, fetchOpts);
        const isVideo = asset.mimeType.startsWith("video/");
        let mediaCategory: "tweet_gif" | "tweet_image" | "tweet_video" = "tweet_image";
        if (isVideo) {
          mediaCategory = "tweet_video";
        } else if (asset.mimeType === "image/gif") {
          mediaCategory = "tweet_gif";
        }
        let mediaId: string | undefined;

        if (!isVideo && bytes.byteLength <= X_DIRECT_UPLOAD_MAX_BYTES) {
          const uploaded = yield* run(
            uploadMedia({
              media: bytesToBase64(bytes),
              media_category: mediaCategory,
            }),
          );
          mediaId = uploaded.data?.id;
        } else {
          const init = yield* run(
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
            yield* run(
              appendMediaUpload({
                id: uploadId,
                media: bytesToBase64(bytes.subarray(offset, offset + X_CHUNK_BYTES)),
                segment_index: segmentIndex,
              }),
            );
            segmentIndex += 1;
          }

          const finalized = yield* run(finalizeMediaUpload({ id: uploadId }));
          mediaId = finalized.data?.id ?? uploadId;

          // Async video/GIF transcoding on X: poll STATUS until succeeded or failed (up to ~45s)
          let processingInfo = finalized.data?.processing_info;
          if (processingInfo !== undefined) {
            const transcodeMediaId = mediaId;
            yield* pollUntilReady<void>({
              maxAttempts: 16,
              onTimeout: { _tag: "Succeed", value: undefined },
              platform: "x",
              poll: (attempt) =>
                Effect.gen(function* () {
                  if (attempt > 0) {
                    const statusRes = yield* run(
                      getMediaUploadStatus({
                        command: "STATUS",
                        media_id: transcodeMediaId,
                      }),
                    );
                    processingInfo = statusRes.data?.processing_info;
                  }

                  if (processingInfo === undefined || processingInfo.state === "succeeded") {
                    return { _tag: "Done" as const, value: undefined };
                  }
                  if (processingInfo.state === "failed") {
                    return {
                      _tag: "Failed" as const,
                      reason: `X media transcoding failed for upload ${transcodeMediaId}`,
                    };
                  }

                  const delayMs = Math.min(
                    3000,
                    Math.max(250, (processingInfo.check_after_secs ?? 2) * 1000),
                  );
                  return { _tag: "Pending" as const, delayMs };
                }),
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

        const trimmedAlt = asset.altText?.trim();
        if (trimmedAlt !== undefined && trimmedAlt.length > 0) {
          yield* run(
            createMediaMetadata({
              id: mediaId,
              metadata: { alt_text: { text: trimmedAlt.slice(0, 1000) } },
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

    for (const [idx, segment] of allSegments.entries()) {
      const responseExit = yield* run(
        createPosts({
          ...(idx === 0 && uploadedMediaIds.length > 0
            ? { media: { media_ids: uploadedMediaIds } }
            : {}),
          ...(previousId !== undefined ? { reply: { in_reply_to_tweet_id: previousId } } : {}),
          text: segment,
        }),
      ).pipe(Effect.result);

      if (responseExit._tag === "Failure") {
        // Mid-thread failure safety: once the root post is live, return partial success with a
        // warning instead of failing the target and double-posting the root on retry.
        if (threadIds.length >= 1) {
          warnings.push(
            `Root post published to X, but reply #${String(idx + 1)} failed: ${responseExit.failure.reason}`,
          );
          break;
        }

        return yield* responseExit.failure;
      }

      const postId = responseExit.success.data?.id;
      if (postId === undefined || postId.length === 0) {
        if (threadIds.length >= 1) {
          warnings.push(
            `Root post published to X, but reply #${String(idx + 1)} returned no post id.`,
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
    const run = makeDistilledRunner(
      "x",
      httpClient,
      XCredentials.fromBearerToken({ bearerToken: credentials.accessToken }),
    );

    const response = yield* run(getPostsById({ id: externalPostId }));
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
