import * as ThreadsCredentials from "@distilled.cloud/meta-threads/Credentials";
import {
  createUserThreads,
  createUserThreadsPublish,
  getContainer,
  getMedia,
  getMediaInsights,
  listUserThreads,
} from "@distilled.cloud/meta-threads/meta-threads";
import * as ThreadsRetry from "@distilled.cloud/meta-threads/Retry";
import { threadsTopicTag } from "@peal/shared/PostText";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { PollStepResult, PublishPostInput, SocialPlatformAdapter } from "./SocialAdapter.ts";
import {
  SocialAdapterError,
  pollUntilReady,
  readInsightRows,
  requireValidOptions,
  runDistilled,
  runPrePublishDistilled,
} from "./SocialAdapter.ts";

const resolveThreadsPermalink = ({
  handleSlug,
  mediaId,
  meta,
}: {
  readonly handleSlug: string;
  readonly mediaId: string;
  readonly meta?:
    | {
        readonly permalink?: string | undefined;
        readonly shortcode?: string | undefined;
      }
    | undefined;
}): string => {
  if (meta?.permalink !== undefined && meta.permalink.length > 0) {
    return meta.permalink;
  }
  if (meta?.shortcode !== undefined && meta.shortcode.length > 0) {
    return `https://www.threads.net/@${handleSlug}/post/${meta.shortcode}`;
  }

  return `https://www.threads.net/@${handleSlug}/post/${mediaId}`;
};

/** The request fields of a post's Threads options. They go with the first post of a chain. */
const threadsPostFields = (targetOptions: PublishPostInput["targetOptions"]) => {
  if (targetOptions.platform !== "threads") {
    return {};
  }
  const topic = targetOptions.topicTag;

  // A field without a value is left out of the request.
  return {
    is_ghost_post: targetOptions.isGhostPost,
    is_spoiler_media: targetOptions.isSpoilerMedia,
    link_attachment: targetOptions.linkAttachment,
    location_id: targetOptions.locationId,
    reply_control: targetOptions.replyControl,
    topic_tag: topic === undefined ? undefined : threadsTopicTag(topic),
  };
};

/**
 * Threads adapter powered by `@distilled.cloud/meta-threads`:
 * - 2-step container + publish flow (`createUserThreads` -> `createUserThreadsPublish`)
 * - Text, image, video, and multi-item carousels + thread replies (`reply_to_id`)
 * - Live verification (`getMedia`) & Day-1 native post insights (`listProfilePosts` + `getMediaInsights`)
 */
export const makeThreadsAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const credentialsLayer = ThreadsCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const response = yield* runDistilled(
      "threads",
      credentialsLayer,
      httpClient,
      listUserThreads({
        fields: ["id", "permalink", "shortcode", "text", "timestamp"],
        limit,
        threads_user_id: credentials.externalAccountId,
      }),
    );

    const posts = response.data ?? [];
    const validPosts = posts.filter((post) => post.id !== undefined && post.id.length > 0);
    const handleSlug = credentials.handle.replace(/^@/, "");
    const nowMs = yield* Clock.currentTimeMillis;
    const fallbackPublishedAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

    return yield* Effect.forEach(
      validPosts,
      (post) =>
        Effect.gen(function* () {
          const id = post.id ?? "";
          const { failedMetricFields, rows } = yield* readInsightRows({
            credentials: credentialsLayer,
            httpClient,
            metricFields: ["views", "likes", "comments", "quotes", "shares"],
            platform: "threads",
            request: Effect.map(
              getMediaInsights({
                metric: ["views", "likes", "replies", "reposts", "quotes", "shares"],
                threads_media_id: id,
              }),
              ({ data }) => data ?? [],
            ),
          });
          const pick = (name: string): number | null => {
            const value = rows.find((metric) => metric.name === name)?.values?.[0]?.value;

            return Schema.is(Schema.Finite)(value) ? Math.max(0, Math.trunc(value)) : null;
          };

          const reposts = pick("reposts");
          const shares = pick("shares");
          const totalShares =
            reposts !== null || shares !== null ? (reposts ?? 0) + (shares ?? 0) : null;

          return {
            caption: post.text ?? null,
            clicks: null,
            comments: pick("replies"),
            externalPostId: id,
            failedMetricFields,
            impressions: null,
            likes: pick("likes"),
            permalink: resolveThreadsPermalink({ handleSlug, mediaId: id, meta: post }),
            platform: "threads" as const,
            publishedAtIso: post.timestamp ?? fallbackPublishedAtIso,
            quotes: pick("quotes"),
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
    yield* requireValidOptions(input);
    const optionFields = threadsPostFields(input.targetOptions);
    const credentials = ThreadsCredentials.fromAccessToken({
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
        label: `Threads media container ${id}`,
        platform: "threads",
        poll: () =>
          runPrePublishDistilled(
            "threads",
            credentials,
            httpClient,
            getContainer({
              fields: ["id", "status", "error_message"],
              threads_container_id: id,
            }),
          ).pipe(
            Effect.flatMap(
              (statusRes): Effect.Effect<PollStepResult<undefined>, SocialAdapterError> => {
                const decoded = Option.getOrUndefined(
                  Schema.decodeUnknownOption(
                    Schema.Struct({
                      error_message: Schema.optional(Schema.String),
                      status: Schema.String,
                    }),
                  )(statusRes),
                );
                const status = decoded?.status;
                if (status === "FINISHED" || status === "PUBLISHED") {
                  return Effect.succeed({ _tag: "done", value: undefined });
                }
                if (status === "ERROR" || status === "EXPIRED") {
                  const errDetail =
                    decoded?.error_message !== undefined && decoded.error_message.length > 0
                      ? ` (${decoded.error_message})`
                      : "";
                  return Effect.fail(
                    new SocialAdapterError({
                      kind: "media_rejected",
                      platform: "threads",
                      reason: `Threads media container ${id} failed processing with status=${status}${errDetail}`,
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
            credentials,
            httpClient,
            createUserThreads({
              ...(!isVideo && item.altText !== undefined ? { alt_text: item.altText } : {}),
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
        credentials,
        httpClient,
        createUserThreads({
          children: childIds,
          ...optionFields,
          media_type: "CAROUSEL",
          text: input.text,
          threads_user_id: threadsUserId,
        }),
      );

      containerId = parent.id;
    } else {
      const container = yield* runPrePublishDistilled(
        "threads",
        credentials,
        httpClient,
        createUserThreads({
          ...(mediaType === "IMAGE" && firstMedia !== undefined
            ? {
                ...(firstMedia.altText !== undefined ? { alt_text: firstMedia.altText } : {}),
                image_url: firstMedia.url,
              }
            : {}),
          ...(mediaType === "VIDEO" && firstMedia !== undefined
            ? { video_url: firstMedia.url }
            : {}),
          ...optionFields,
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

    // Text takes Threads a moment too. Published any sooner, the post "does not exist".
    yield* pollContainer(containerId);

    const published = yield* runDistilled(
      "threads",
      credentials,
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
        credentials,
        httpClient,
        createUserThreads({
          media_type: "TEXT",
          reply_to_id: replyToId,
          text: reply.text,
          threads_user_id: threadsUserId,
        }),
      ).pipe(
        Effect.tap(({ id }) => (id === undefined ? Effect.void : pollContainer(id))),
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
        const replyPubExit = yield* runDistilled(
          "threads",
          credentials,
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
    const maybeMediaDetails = yield* getMedia({
      fields: ["id", "permalink", "shortcode"],
      threads_media_id: rootId,
    }).pipe(
      ThreadsRetry.none,
      Effect.provide(credentials),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.option,
    );
    const permalink = resolveThreadsPermalink({
      handleSlug,
      mediaId: rootId,
      meta: Option.getOrUndefined(maybeMediaDetails),
    });

    return {
      externalPostId: rootId,
      ...(firstCommentId !== undefined ? { firstCommentId } : {}),
      liveVerified: true,
      mode: "direct" as const,
      permalink,
      platform: "threads" as const,
      threadIds,
      warnings,
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId) {
    const credentialsLayer = ThreadsCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const media = yield* runDistilled(
      "threads",
      credentialsLayer,
      httpClient,
      getMedia({
        fields: ["id", "permalink", "shortcode"],
        threads_media_id: externalPostId,
      }),
    );

    const ok = media.id === externalPostId;
    const handleSlug = credentials.handle.replace(/^@/, "");

    return {
      externalPostId,
      permalink: resolveThreadsPermalink({ handleSlug, mediaId: externalPostId, meta: media }),
      platform: "threads" as const,
      publiclyVisible: ok,
      verified: ok,
    };
  }),
});
