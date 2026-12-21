import * as ThreadsCredentials from "@distilled.cloud/meta-threads/Credentials";
import {
  createUserThreads,
  createUserThreadsPublish,
  getMedia,
  getMediaInsights,
  listProfilePosts,
} from "@distilled.cloud/meta-threads/meta-threads";
import * as ThreadsRetry from "@distilled.cloud/meta-threads/Retry";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { PollStepResult, SocialPlatformAdapter } from "./SocialAdapter.ts";
import {
  SocialAdapterError,
  pollUntilReady,
  runDistilled,
  runPrePublishDistilled,
} from "./SocialAdapter.ts";

/**
 * Threads adapter powered by `@distilled.cloud/meta-threads`:
 * - 2-step container + publish flow (`createUserThreads` -> `createUserThreadsPublish`)
 * - Text, image, video, and multi-item carousels + thread replies (`reply_to_id`)
 * - Live verification (`getMedia`) & Day-1 native post insights (`listProfilePosts` + `getMediaInsights`)
 */
export const makeThreadsAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const creds = ThreadsCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const response = yield* runDistilled(
      "threads",
      creds,
      httpClient,
      listProfilePosts({
        fields: ["id", "permalink", "timestamp"],
        limit,
        username: credentials.handle.replace(/^@/, ""),
      }),
    );

    const posts = response.data ?? [];
    const validPosts = posts.filter((post) => post.id !== undefined && post.id.length > 0);

    return yield* Effect.forEach(
      validPosts,
      (post) =>
        Effect.gen(function* () {
          const id = post.id ?? "";
          const insights = yield* getMediaInsights({
            metric: ["views", "likes", "replies", "reposts", "quotes", "shares"],
            threads_media_id: id,
          }).pipe(
            Effect.provide(creds),
            Effect.provideService(HttpClient.HttpClient, httpClient),
            Effect.orElseSucceed(() => ({ data: [] })),
          );
          const rows = insights.data ?? [];
          const pick = (name: string): number | null => {
            const v = rows.find((m) => m.name === name)?.values?.[0]?.value;

            return Schema.is(Schema.Finite)(v) ? Math.max(0, Math.trunc(v)) : null;
          };

          const reposts = pick("reposts");
          const quotes = pick("quotes");
          const shares = pick("shares");
          const totalShares =
            reposts !== null || quotes !== null || shares !== null
              ? (reposts ?? 0) + (quotes ?? 0) + (shares ?? 0)
              : null;

          return {
            clicks: null,
            comments: pick("replies"),
            externalPostId: id,
            impressions: null,
            likes: pick("likes"),
            permalink:
              post.permalink ??
              `https://www.threads.net/@${credentials.handle.replace(/^@/, "")}/post/${id}`,
            platform: "threads" as const,
            publishedAtIso: post.timestamp ?? "2026-12-15T00:00:00.000Z",
            reach: null,
            saves: null,
            shares: totalShares,
            source: "native" as const,
            views: pick("views"),
          };
        }),
      { concurrency: 4 },
    );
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

    const pollContainer = (id: string) =>
      pollUntilReady<undefined>({
        label: `Threads video container ${id}`,
        platform: "threads",
        poll: () =>
          runPrePublishDistilled(
            "threads",
            creds,
            httpClient,
            getMedia({
              fields: ["id", "status"],
              threads_media_id: id,
            }),
          ).pipe(
            Effect.flatMap(
              (statusRes): Effect.Effect<PollStepResult<undefined>, SocialAdapterError> => {
                const status = Option.getOrUndefined(
                  Schema.decodeUnknownOption(Schema.Struct({ status: Schema.String }))(statusRes),
                )?.status;
                if (status === "FINISHED" || status === "PUBLISHED") {
                  return Effect.succeed({ _tag: "done", value: undefined });
                }
                if (status === "ERROR" || status === "EXPIRED") {
                  return Effect.fail(
                    new SocialAdapterError({
                      kind: "media_rejected",
                      platform: "threads",
                      reason: `Threads video container ${id} failed processing with status=${status}`,
                    }),
                  );
                }
                return Effect.succeed({ _tag: "pending" });
              },
            ),
          ),
      });

    let containerId: string | undefined;

    if (mediaType === "CAROUSEL") {
      const childIds = yield* Effect.forEach(
        input.media,
        (item) => {
          const isVideo = item.mimeType.startsWith("video/");

          return runPrePublishDistilled(
            "threads",
            creds,
            httpClient,
            createUserThreads({
              ...(isVideo ? { video_url: item.url } : { image_url: item.url }),
              is_carousel_item: true,
              media_type: isVideo ? "VIDEO" : "IMAGE",
              threads_user_id: threadsUserId,
            }),
          ).pipe(
            Effect.flatMap((child) => {
              const childId = child.id;
              if (childId === undefined || childId.length === 0) {
                return Effect.fail(
                  new SocialAdapterError({
                    kind: "media_rejected",
                    platform: "threads",
                    reason: "Threads carousel child container returned no id",
                  }),
                );
              }
              if (isVideo) {
                return pollContainer(childId).pipe(Effect.as(childId));
              }
              return Effect.succeed(childId);
            }),
          );
        },
        { concurrency: 3 },
      );

      const parent = yield* runPrePublishDistilled(
        "threads",
        creds,
        httpClient,
        createUserThreads({
          children: childIds,
          media_type: "CAROUSEL",
          text: input.text,
          threads_user_id: threadsUserId,
        }),
      );

      containerId = parent.id;
    } else {
      const container = yield* runPrePublishDistilled(
        "threads",
        creds,
        httpClient,
        createUserThreads({
          ...(mediaType === "IMAGE" && firstMedia !== undefined
            ? { image_url: firstMedia.url }
            : {}),
          ...(mediaType === "VIDEO" && firstMedia !== undefined
            ? { video_url: firstMedia.url }
            : {}),
          media_type: mediaType,
          text: input.text,
          threads_user_id: threadsUserId,
        }),
      );

      containerId = container.id;
    }

    if (containerId === undefined || containerId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "pre_publish_error",
        platform: "threads",
        reason: "Threads createUserThreads returned no container id",
      });
    }

    if (input.media.some((item) => item.mimeType.startsWith("video/"))) {
      yield* pollContainer(containerId);
    }

    const published = yield* runDistilled(
      "threads",
      creds,
      httpClient,
      createUserThreadsPublish({
        creation_id: containerId,
        threads_user_id: threadsUserId,
      }).pipe(ThreadsRetry.none),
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
      const replyContainerExit = yield* runDistilled(
        "threads",
        creds,
        httpClient,
        createUserThreads({
          media_type: "TEXT",
          reply_to_id: replyToId,
          text: reply.text,
          threads_user_id: threadsUserId,
        }),
      ).pipe(Effect.result);

      if (replyContainerExit._tag === "Failure") {
        warnings.push(
          `Root post published to Threads, but ${reply.isFirstComment ? "first comment" : "thread reply"} failed: ${replyContainerExit.failure.reason}`,
        );
        break;
      }

      const replyContainer = replyContainerExit.success;

      if (replyContainer.id !== undefined) {
        const replyPubExit = yield* runDistilled(
          "threads",
          creds,
          httpClient,
          createUserThreadsPublish({
            creation_id: replyContainer.id,
            threads_user_id: threadsUserId,
          }).pipe(ThreadsRetry.none),
        ).pipe(Effect.result);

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

    const media = yield* runDistilled(
      "threads",
      creds,
      httpClient,
      getMedia({
        fields: ["id", "permalink"],
        threads_media_id: externalPostId,
      }),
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
