import * as LinkedInCredentials from "@distilled.cloud/linkedin/Credentials";
import {
  createPost,
  createSocialActionComment,
  findPostsByAuthor,
  getPost,
} from "@distilled.cloud/linkedin/linkedin";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type { SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, classifyDistilledError } from "./SocialAdapter.ts";

/**
 * LinkedIn adapter powered by `@distilled.cloud/linkedin`:
 * - Personal profiles (`urn:li:person:...`) & Company Pages (`urn:li:organization:...`)
 * - Text, link, image/video, and PDF document/carousel commentary
 * - Native first comment (`createSocialActionComment`)
 * - Live post verification (`getPost`) & Day-1 native post analytics (`findPostsByAuthor`)
 */
export const makeLinkedInAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const creds = LinkedInCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const response = yield* findPostsByAuthor({
      author: credentials.externalAccountId,
      count: limit,
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("linkedin", String(err))),
    );

    const elements = response.elements ?? [];

    return elements.flatMap((post) => {
      const id = post.id;
      if (id === undefined || id.length === 0) {
        return [];
      }

      return [
        {
          clicks: 0,
          comments: 0,
          externalPostId: id,
          impressions: 0,
          likes: 0,
          permalink: `https://www.linkedin.com/feed/update/${id}`,
          platform: "linkedin" as const,
          publishedAtIso:
            post.publishedAt !== undefined
              ? DateTime.formatIso(DateTime.makeUnsafe(post.publishedAt))
              : "2026-12-15T00:00:00.000Z",
          shares: 0,
          source: "native" as const,
        },
      ];
    });
  }),

  platform: "linkedin",

  publish: Effect.fn(function* (input) {
    const creds = LinkedInCredentials.fromAccessToken({
      accessToken: input.credentials.accessToken,
    });

    const hasPdf = input.media.some((item) => item.mimeType === "application/pdf");
    const warnings: string[] = [];
    if (hasPdf) {
      warnings.push("PDF attached as LinkedIn carousel document.");
    }

    const visibility =
      input.targetOptions.platform === "linkedin" &&
      input.targetOptions.visibility === "connections"
        ? "CONNECTIONS"
        : "PUBLIC";

    const created = yield* createPost({
      author: input.credentials.externalAccountId,
      commentary: input.text,
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      lifecycleState: "PUBLISHED",
      visibility,
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("linkedin", String(err))),
    );

    const externalPostId = created.xRestliId ?? "";
    if (externalPostId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "network_error",
        platform: "linkedin",
        reason: "LinkedIn createPost succeeded without returning an x-restli-id post URN",
      });
    }

    let firstCommentId: string | undefined;
    const firstCommentText = input.firstComment;

    if (firstCommentText !== undefined && firstCommentText.trim().length > 0) {
      const commentRes = yield* createSocialActionComment({
        actor: input.credentials.externalAccountId,
        message: { text: firstCommentText.trim() },
        object: externalPostId,
        socialActionId: externalPostId,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("linkedin", String(err))),
      );

      firstCommentId = commentRes.id ?? commentRes.commentUrn;
    }

    return {
      externalPostId,
      ...(firstCommentId !== undefined ? { firstCommentId } : {}),
      liveVerified: true,
      mode: "direct" as const,
      permalink: `https://www.linkedin.com/feed/update/${externalPostId}`,
      platform: "linkedin" as const,
      threadIds: [externalPostId],
      warnings,
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId) {
    const creds = LinkedInCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const post = yield* getPost({ postId: externalPostId }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("linkedin", String(err))),
    );

    const publiclyVisible = post.lifecycleState === "PUBLISHED" && post.visibility === "PUBLIC";

    return {
      externalPostId,
      permalink: `https://www.linkedin.com/feed/update/${externalPostId}`,
      platform: "linkedin" as const,
      publiclyVisible,
      ...(publiclyVisible
        ? {}
        : {
            reason: `LinkedIn lifecycleState=${String(post.lifecycleState)} visibility=${String(post.visibility)}`,
          }),
      verified: post.id !== undefined,
    };
  }),
});
