import * as MetaCredentials from "@distilled.cloud/meta-business/Credentials";
import {
  createPageFeed,
  createPagePhotos,
  createPagePostComments,
  createPageVideos,
  getPagePost,
  listPagePostInsights,
  listPagePublishedPosts,
} from "@distilled.cloud/meta-business/meta-business";
import * as MetaRetry from "@distilled.cloud/meta-business/Retry";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, runDistilled, runPrePublishDistilled } from "./SocialAdapter.ts";

/**
 * Facebook Pages adapter powered by `@distilled.cloud/meta-business` (Graph API v27.0):
 * - Publishes native photos (`createPagePhotos`), multi-photo posts (`createPagePhotos` with `published: false` -> `createPageFeed` with `attached_media`), native videos (`createPageVideos`), and feed/link posts (`createPageFeed`)
 * - Verifies live post availability (`getPagePost`)
 * - Syncs Day-1 organic insights (`listPagePublishedPosts` + `listPagePostInsights`) using `post_media_view`
 */
export const makeFacebookAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const creds = MetaCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const list = yield* listPagePublishedPosts({
      fields: ["id", "permalink_url", "created_time", "shares"],
      limit,
      page_id: credentials.externalAccountId,
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.orElseSucceed(() => ({ data: [] })),
    );

    const items = list.data ?? [];
    const nowMs = yield* Clock.currentTimeMillis;
    const fallbackPublishedAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

    return yield* Effect.forEach(
      items,
      (post) =>
        Effect.gen(function* () {
          const postId = post.id ?? "";
          if (postId.length === 0) {
            return null;
          }

          // Graph API v27.0: `post_media_view` & `post_total_media_view_unique` replaced purged `post_impressions`.
          const insights = yield* listPagePostInsights({
            metric: ["post_media_view", "post_total_media_view_unique"],
            page_post_id: postId,
          }).pipe(
            Effect.provide(creds),
            Effect.provideService(HttpClient.HttpClient, httpClient),
            Effect.orElseSucceed(() => ({ data: [] })),
          );
          const metricRows = insights.data ?? [];
          const pick = (name: string): number | null => {
            const v = metricRows.find((m) => m.name === name)?.values?.[0]?.value;

            return Schema.is(Schema.Finite)(v) ? Math.max(0, Math.trunc(v)) : null;
          };

          const rawShares = post.shares;
          const shareCount =
            rawShares !== undefined && Schema.is(Schema.Finite)(rawShares["count"])
              ? Math.trunc(rawShares["count"])
              : null;

          return {
            clicks: null,
            comments: null,
            externalPostId: postId,
            impressions: null,
            likes: null,
            permalink: post.permalink_url ?? `https://www.facebook.com/${postId}`,
            platform: "facebook" as const,
            publishedAtIso: post.created_time ?? fallbackPublishedAtIso,
            reach: pick("post_total_media_view_unique"),
            saves: null,
            shares: shareCount,
            source: "native" as const,
            views: pick("post_media_view"),
          };
        }),
      { concurrency: 4 },
    ).pipe(Effect.map((rows) => rows.filter((row) => row !== null)));
  }),

  platform: "facebook",

  publish: Effect.fn(function* (input) {
    const creds = MetaCredentials.fromAccessToken({
      accessToken: input.credentials.accessToken,
    });
    const pageId = input.credentials.externalAccountId;
    const videoAsset = input.media.find((item) => item.mimeType.startsWith("video/"));
    const imageAssets = input.media.filter((item) => item.mimeType.startsWith("image/"));
    let postId = "";

    const publishFeedPost = (params: Parameters<typeof createPageFeed>[0]) =>
      runDistilled("facebook", creds, httpClient, createPageFeed(params).pipe(MetaRetry.none)).pipe(
        Effect.map((created) =>
          Option.getOrElse(
            Schema.decodeUnknownOption(Schema.NonEmptyString)(created["id"]),
            () => "",
          ),
        ),
      );

    if (videoAsset !== undefined) {
      const videoTitle =
        input.targetOptions.platform === "facebook"
          ? input.targetOptions.videoTitle?.trim()
          : undefined;
      const createdVideo = yield* runDistilled(
        "facebook",
        creds,
        httpClient,
        createPageVideos({
          description: input.text,
          file_url: videoAsset.url,
          page_id: pageId,
          published: true,
          ...(videoTitle !== undefined && videoTitle.length > 0 ? { title: videoTitle } : {}),
        }).pipe(MetaRetry.none),
      );

      postId = createdVideo.id ?? "";
    } else if (imageAssets.length > 1) {
      const stagedPhotoIds = yield* Effect.forEach(
        imageAssets,
        (image) =>
          runPrePublishDistilled(
            "facebook",
            creds,
            httpClient,
            createPagePhotos({
              ...(image.altText !== undefined ? { alt_text_custom: image.altText } : {}),
              page_id: pageId,
              published: false,
              url: image.url,
            }),
          ).pipe(
            Effect.flatMap((photo) => {
              const photoId = photo.id;
              if (photoId === undefined || photoId.length === 0) {
                return Effect.fail(
                  new SocialAdapterError({
                    kind: "media_rejected",
                    platform: "facebook",
                    reason: "Facebook unpublished photo upload returned no photo id",
                  }),
                );
              }
              return Effect.succeed(photoId);
            }),
          ),
        { concurrency: 3 },
      );

      postId = yield* publishFeedPost({
        attached_media: stagedPhotoIds.map((mediaFbid) => ({ media_fbid: mediaFbid })),
        message: input.text,
        page_id: pageId,
        published: true,
      });
    } else if (imageAssets.length === 1 && imageAssets[0] !== undefined) {
      const firstPhoto = imageAssets[0];
      const createdPhoto = yield* runDistilled(
        "facebook",
        creds,
        httpClient,
        createPagePhotos({
          ...(firstPhoto.altText !== undefined ? { alt_text_custom: firstPhoto.altText } : {}),
          caption: input.text,
          page_id: pageId,
          published: true,
          url: firstPhoto.url,
        }).pipe(MetaRetry.none),
      );

      postId = createdPhoto.id ?? "";
    } else {
      const linkUrl = input.linkCard?.url;
      postId = yield* publishFeedPost({
        ...(linkUrl !== undefined ? { link: linkUrl } : {}),
        message: input.text,
        page_id: pageId,
        published: true,
      });
    }

    if (postId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "network_error",
        platform: "facebook",
        reason: "Facebook Page publish returned no post id",
      });
    }

    const warnings: string[] = [];
    let firstCommentId: string | undefined;
    const firstCommentText = input.firstComment?.trim();

    if (firstCommentText !== undefined && firstCommentText.length > 0) {
      const commentExit = yield* runDistilled(
        "facebook",
        creds,
        httpClient,
        createPagePostComments({
          message: firstCommentText,
          page_post_id: postId,
        }).pipe(MetaRetry.none),
      ).pipe(Effect.result);

      if (commentExit._tag === "Success") {
        firstCommentId = commentExit.success.id;
      } else {
        warnings.push(
          `Post published to Facebook, but optional first comment failed: ${commentExit.failure.reason}`,
        );
      }
    }

    return {
      externalPostId: postId,
      ...(firstCommentId !== undefined ? { firstCommentId } : {}),
      liveVerified: true,
      mode: "direct" as const,
      permalink: `https://www.facebook.com/${postId}`,
      platform: "facebook" as const,
      threadIds: [postId],
      warnings,
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId) {
    const creds = MetaCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const post = yield* runDistilled(
      "facebook",
      creds,
      httpClient,
      getPagePost({
        fields: ["id", "permalink_url"],
        page_post_id: externalPostId,
      }),
    );

    const ok = post.id === externalPostId;

    return {
      externalPostId,
      permalink: post.permalink_url ?? `https://www.facebook.com/${externalPostId}`,
      platform: "facebook" as const,
      publiclyVisible: ok,
      verified: ok,
    };
  }),
});
