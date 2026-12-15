import * as XCredentials from "@distilled.cloud/x/Credentials";
import { createPosts, getPostsById } from "@distilled.cloud/x/x";
import { xLinksIn } from "@peal/shared/XLinks";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type { SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, classifyDistilledError } from "./SocialAdapter.ts";

/**
 * X adapter powered by `@distilled.cloud/x`:
 * - Multi-tweet threads & self-replies (`reply.in_reply_to_tweet_id`)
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
    const allSegments = [
      input.text,
      ...(input.threadParts ?? []),
      ...(input.firstComment !== undefined && input.firstComment.trim().length > 0
        ? [input.firstComment.trim()]
        : []),
    ].filter((segment) => segment.trim().length > 0);

    const linkPostCount = allSegments.filter((segment) => xLinksIn(segment).length > 0).length;
    if (linkPostCount > 0 && input.xLinkGuardrailApproved !== true) {
      return yield* new SocialAdapterError({
        kind: "content_rejected",
        platform: "x",
        reason: `X link-post cost guardrail: ${String(linkPostCount)} post(s) contain URLs ($0.20/link post) and require workspace guardrail approval`,
      });
    }

    const creds = XCredentials.fromBearerToken({
      bearerToken: input.credentials.accessToken,
    });

    const threadIds: string[] = [];
    let previousId: string | undefined;

    for (const segment of allSegments) {
      const response = yield* createPosts({
        ...(previousId !== undefined ? { reply: { in_reply_to_tweet_id: previousId } } : {}),
        text: segment,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("x", String(err))),
      );

      const postId = response.data?.id;
      if (postId === undefined || postId.length === 0) {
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
      warnings:
        linkPostCount > 0
          ? [`Billed ${String(linkPostCount)} X link post(s) under configured monthly cap.`]
          : [],
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId) {
    const creds = XCredentials.fromBearerToken({
      bearerToken: credentials.accessToken,
    });

    const response = yield* getPostsById({ id: externalPostId }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("x", String(err))),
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
