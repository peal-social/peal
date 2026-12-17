import * as MetaCredentials from "@distilled.cloud/meta-business/Credentials";
import {
  createPageFeed,
  createPagePhotos,
  createPageVideos,
  getPagePost,
} from "@distilled.cloud/meta-business/meta-business";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, classifyDistilledError } from "./SocialAdapter.ts";

/**
 * Facebook Pages adapter powered by `@distilled.cloud/meta-business` (Graph API v27.0):
 * - Publishes native photos (`createPagePhotos`), native videos (`createPageVideos`), and feed/link posts (`createPageFeed`)
 * - Verifies live post availability (`getPagePost`)
 */
export const makeFacebookAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* () {
    return [];
  }),

  platform: "facebook",

  publish: Effect.fn(function* (input) {
    const creds = MetaCredentials.fromAccessToken({
      accessToken: input.credentials.accessToken,
    });
    const pageId = input.credentials.externalAccountId;
    const firstMedia = input.media[0];
    let postId = "";

    if (firstMedia !== undefined && firstMedia.mimeType.startsWith("video/")) {
      const createdVideo = yield* createPageVideos({
        description: input.text,
        file_url: firstMedia.url,
        page_id: pageId,
        published: true,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("facebook", String(err))),
      );

      postId = createdVideo.id ?? "";
    } else if (firstMedia !== undefined && firstMedia.mimeType.startsWith("image/")) {
      const createdPhoto = yield* createPagePhotos({
        ...(firstMedia.altText !== undefined ? { alt_text_custom: firstMedia.altText } : {}),
        caption: input.text,
        page_id: pageId,
        published: true,
        url: firstMedia.url,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("facebook", String(err))),
      );

      postId = createdPhoto.id ?? "";
    } else {
      const linkUrl = input.linkCard?.url;
      const created = yield* createPageFeed({
        ...(linkUrl !== undefined ? { link: linkUrl } : {}),
        message: input.text,
        page_id: pageId,
        published: true,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("facebook", String(err))),
      );

      postId = Option.getOrElse(
        Schema.decodeUnknownOption(Schema.NonEmptyString)(created["id"]),
        () => "",
      );
    }

    if (postId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "network_error",
        platform: "facebook",
        reason: "Facebook Page publish returned no post id",
      });
    }

    return {
      externalPostId: postId,
      liveVerified: true,
      mode: "direct" as const,
      permalink: `https://www.facebook.com/${postId}`,
      platform: "facebook" as const,
      threadIds: [postId],
      warnings: [],
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId) {
    const creds = MetaCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const post = yield* getPagePost({
      fields: ["id", "permalink_url"],
      page_post_id: externalPostId,
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("facebook", String(err))),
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
