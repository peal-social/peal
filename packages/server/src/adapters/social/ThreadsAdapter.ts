import * as ThreadsCredentials from "@distilled.cloud/meta-threads/Credentials";
import {
  createUserThreads,
  createUserThreadsPublish,
  getMedia,
  listProfilePosts,
} from "@distilled.cloud/meta-threads/meta-threads";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, classifyDistilledError } from "./SocialAdapter.ts";

/**
 * Threads adapter powered by `@distilled.cloud/meta-threads`:
 * - 2-step container + publish flow (`createUserThreads` -> `createUserThreadsPublish`)
 * - Text, image, video, and multi-item carousels + thread replies (`reply_to_id`)
 * - Live verification (`getMedia`) & Day-1 native posts (`listProfilePosts`)
 */
export const makeThreadsAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const creds = ThreadsCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const response = yield* listProfilePosts({
      fields: ["id", "permalink", "timestamp"],
      limit,
      username: credentials.handle.replace(/^@/, ""),
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("threads", String(err))),
    );

    const posts = response.data ?? [];

    return posts.flatMap((post) => {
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
          permalink:
            post.permalink ??
            `https://www.threads.net/@${credentials.handle.replace(/^@/, "")}/post/${id}`,
          platform: "threads" as const,
          publishedAtIso: post.timestamp ?? "2026-12-15T00:00:00.000Z",
          shares: 0,
          source: "native" as const,
        },
      ];
    });
  }),

  platform: "threads",

  publish: Effect.fn(function* (input) {
    const creds = ThreadsCredentials.fromAccessToken({
      accessToken: input.credentials.accessToken,
    });
    const threadsUserId = input.credentials.externalAccountId;
    const firstMedia = input.media[0];

    let mediaType: "TEXT" | "IMAGE" | "VIDEO" | "CAROUSEL" = "TEXT";
    if (input.media.length > 1) {
      mediaType = "CAROUSEL";
    } else if (firstMedia !== undefined) {
      mediaType = firstMedia.mimeType.startsWith("video/") ? "VIDEO" : "IMAGE";
    }

    let containerId: string | undefined;

    if (mediaType === "CAROUSEL") {
      const childIds = yield* Effect.forEach(
        input.media,
        (item) => {
          const isVideo = item.mimeType.startsWith("video/");

          return createUserThreads({
            ...(isVideo ? { video_url: item.url } : { image_url: item.url }),
            is_carousel_item: true,
            media_type: isVideo ? "VIDEO" : "IMAGE",
            threads_user_id: threadsUserId,
          }).pipe(
            Effect.provide(creds),
            Effect.provideService(HttpClient.HttpClient, httpClient),
            Effect.mapError((err) => classifyDistilledError("threads", String(err))),
            Effect.flatMap((child) =>
              child.id !== undefined
                ? Effect.succeed(child.id)
                : new SocialAdapterError({
                    kind: "media_rejected",
                    platform: "threads",
                    reason: "Threads carousel child container returned no id",
                  }),
            ),
          );
        },
        { concurrency: 3 },
      );

      const parent = yield* createUserThreads({
        children: childIds,
        media_type: "CAROUSEL",
        text: input.text,
        threads_user_id: threadsUserId,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("threads", String(err))),
      );

      containerId = parent.id;
    } else {
      const container = yield* createUserThreads({
        ...(mediaType === "IMAGE" && firstMedia !== undefined ? { image_url: firstMedia.url } : {}),
        ...(mediaType === "VIDEO" && firstMedia !== undefined ? { video_url: firstMedia.url } : {}),
        media_type: mediaType,
        text: input.text,
        threads_user_id: threadsUserId,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("threads", String(err))),
      );

      containerId = container.id;
    }

    if (containerId === undefined || containerId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "network_error",
        platform: "threads",
        reason: "Threads createUserThreads returned no container id",
      });
    }

    if (input.media.some((item) => item.mimeType.startsWith("video/"))) {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const statusRes = yield* getMedia({
          fields: ["id", "status"],
          threads_media_id: containerId,
        }).pipe(
          Effect.provide(creds),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.orElseSucceed(() => undefined),
        );

        const status = Option.getOrUndefined(
          Schema.decodeUnknownOption(Schema.Struct({ status: Schema.String }))(statusRes),
        )?.status;
        if (status === undefined || status === "FINISHED" || status === "PUBLISHED") {
          break;
        }
        if (status === "ERROR" || status === "EXPIRED") {
          return yield* new SocialAdapterError({
            kind: "media_rejected",
            platform: "threads",
            reason: `Threads video container failed processing with status=${status}`,
          });
        }

        if (attempt < 19) {
          let backoffMs = 2000;
          if (attempt < 2) {
            backoffMs = 250;
          } else if (attempt < 6) {
            backoffMs = 1000;
          }
          yield* Effect.sleep(Duration.millis(backoffMs));
        }
      }
    }

    const published = yield* createUserThreadsPublish({
      creation_id: containerId,
      threads_user_id: threadsUserId,
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("threads", String(err))),
    );

    const rootId = published.id;
    if (rootId === undefined || rootId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "network_error",
        platform: "threads",
        reason: "Threads createUserThreadsPublish returned no media id",
      });
    }

    const threadIds: string[] = [rootId];
    const warnings: string[] = [];
    let replyToId = rootId;
    let firstCommentId: string | undefined;
    const trimmedFirstComment = input.firstComment?.trim();
    const replies: ReadonlyArray<{ readonly isFirstComment: boolean; readonly text: string }> = [
      ...(input.threadParts ?? []).map((text) => ({ isFirstComment: false, text })),
      ...(trimmedFirstComment !== undefined && trimmedFirstComment.length > 0
        ? [{ isFirstComment: true, text: trimmedFirstComment }]
        : []),
    ];

    for (const reply of replies) {
      const replyContainerExit = yield* createUserThreads({
        media_type: "TEXT",
        reply_to_id: replyToId,
        text: reply.text,
        threads_user_id: threadsUserId,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("threads", String(err))),
        Effect.result,
      );

      if (replyContainerExit._tag === "Failure") {
        warnings.push(
          `Root post published to Threads, but ${reply.isFirstComment ? "first comment" : "thread reply"} failed: ${replyContainerExit.failure.reason}`,
        );
        break;
      }

      const replyContainer = replyContainerExit.success;

      if (replyContainer.id !== undefined) {
        const replyPubExit = yield* createUserThreadsPublish({
          creation_id: replyContainer.id,
          threads_user_id: threadsUserId,
        }).pipe(
          Effect.provide(creds),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.mapError((err) => classifyDistilledError("threads", String(err))),
          Effect.result,
        );

        if (replyPubExit._tag === "Failure") {
          warnings.push(
            `Root post published to Threads, but ${reply.isFirstComment ? "first comment" : "thread reply"} publish failed: ${replyPubExit.failure.reason}`,
          );
          break;
        }

        const replyPub = replyPubExit.success;

        if (replyPub.id !== undefined) {
          threadIds.push(replyPub.id);
          replyToId = replyPub.id;
          if (reply.isFirstComment) {
            firstCommentId = replyPub.id;
          }
        }
      }
    }

    const handleSlug = input.credentials.handle.replace(/^@/, "");

    return {
      externalPostId: rootId,
      ...(firstCommentId !== undefined ? { firstCommentId } : {}),
      liveVerified: true,
      mode: "direct" as const,
      permalink: `https://www.threads.net/@${handleSlug}/post/${rootId}`,
      platform: "threads" as const,
      threadIds,
      warnings,
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId) {
    const creds = ThreadsCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const media = yield* getMedia({
      fields: ["id", "permalink"],
      threads_media_id: externalPostId,
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("threads", String(err))),
    );

    const ok = media.id === externalPostId;

    return {
      externalPostId,
      permalink:
        media.permalink ??
        `https://www.threads.net/@${credentials.handle.replace(/^@/, "")}/post/${externalPostId}`,
      platform: "threads" as const,
      publiclyVisible: ok,
      verified: ok,
    };
  }),
});
