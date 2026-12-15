import * as MetaCredentials from "@distilled.cloud/meta-business/Credentials";
import { createPageFeed, getPagePost } from "@distilled.cloud/meta-business/meta-business";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, classifyDistilledError } from "./SocialAdapter.ts";

/**
 * Facebook Pages adapter powered by `@distilled.cloud/meta-business` (Graph API v27.0):
 * - Publishes page feed posts (`createPageFeed`) with message and optional link/media URL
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
    const linkUrl = input.linkCard?.url ?? input.media[0]?.url;

    const created = yield* createPageFeed({
      ...(linkUrl !== undefined ? { link: linkUrl } : {}),
      message: input.text,
      page_id: input.credentials.externalAccountId,
      published: true,
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("facebook", String(err))),
    );

    const postId = Option.getOrElse(
      Schema.decodeUnknownOption(Schema.NonEmptyString)(created["id"]),
      () => "",
    );
    if (postId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "network_error",
        platform: "facebook",
        reason: "Facebook Page feed publish returned no post id",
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
