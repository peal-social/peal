import * as MetaCredentials from "@distilled.cloud/meta-business/Credentials";
import type { CreateIGUserMediaRequest } from "@distilled.cloud/meta-business/meta-business";
import {
  createIGMediaComments,
  createIGUserMedia,
  createIGUserMediaPublish,
  getIGMedia,
  listIGMediaInsights,
  listIGUserMedia,
} from "@distilled.cloud/meta-business/meta-business";
import * as MetaRetry from "@distilled.cloud/meta-business/Retry";
import { instagramCoverTypes, maxInstagramCoverByteSize } from "@peal/shared/TargetOptions";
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

const resolveInstagramPermalink = (
  mediaId: string,
  meta?: { readonly permalink?: string | undefined; readonly shortcode?: string | undefined },
): string => {
  if (meta?.permalink !== undefined && meta.permalink.length > 0) {
    return meta.permalink;
  }
  if (meta?.shortcode !== undefined && meta.shortcode.length > 0) {
    return `https://www.instagram.com/p/${meta.shortcode}/`;
  }

  return `https://www.instagram.com/p/${mediaId}/`;
};

const readInsightNumber = (
  metrics: ReadonlyArray<{
    readonly name?: string | undefined;
    readonly values?: ReadonlyArray<{ readonly value?: unknown }> | undefined;
  }>,
  name: string,
): number | null => {
  const entry = metrics.find((metric) => metric.name === name);
  const value = entry?.values?.[0]?.value;

  return Schema.is(Schema.Finite)(value) ? Math.max(0, Math.trunc(value)) : null;
};

const graduationStrategies = { manual: "MANUAL", performance: "SS_PERFORMANCE" } as const;
const coverTypes: readonly string[] = instagramCoverTypes;

const collaboratorsField = (targetOptions: PublishPostInput["targetOptions"]) => {
  const names =
    targetOptions.platform === "instagram"
      ? (targetOptions.collaborators ?? []).map((name) => name.trim().replace(/^@/u, ""))
      : [];

  return names.length > 0 ? { collaborators: names } : {};
};

/** The request fields only a Reel has. Instagram reads the cover from its address, like the video. */
const reelFieldsOf = ({
  coverMedia,
  targetOptions,
}: PublishPostInput): Effect.Effect<Partial<CreateIGUserMediaRequest>, SocialAdapterError> => {
  if (targetOptions.platform !== "instagram") {
    return Effect.succeed({});
  }
  if (
    coverMedia !== undefined &&
    (!coverTypes.includes(coverMedia.mimeType) || coverMedia.byteSize > maxInstagramCoverByteSize)
  ) {
    return Effect.fail(
      new SocialAdapterError({
        kind: "media_rejected",
        platform: "instagram",
        reason: "An Instagram Reel cover must be a JPEG image of at most 8 MB",
      }),
    );
  }

  return Effect.succeed({
    ...(targetOptions.audioName !== undefined ? { audio_name: targetOptions.audioName } : {}),
    ...(coverMedia !== undefined ? { cover_url: coverMedia.url } : {}),
    ...(targetOptions.thumbOffsetMs !== undefined
      ? { thumb_offset: String(targetOptions.thumbOffsetMs) }
      : {}),
    ...(targetOptions.trialReel !== undefined
      ? {
          trial_params: {
            graduation_strategy: graduationStrategies[targetOptions.trialReel],
          },
        }
      : {}),
  });
};

/**
 * Instagram adapter powered by `@distilled.cloud/meta-business` (Graph API v27.0):
 * - Single photo feed posts (zero re-compression direct media URL)
 * - Multi-item Carousels (`is_carousel_item` -> `CAROUSEL`)
 * - Reels (`media_type: "REELS"`)
 * - Stories — BOTH photo AND video (`media_type: "STORIES"`)
 * - Optional scheduled first comment (`createIGMediaComments`, non-fatal on permission/upstream error)
 * - Live post verification (`getIGMedia`) & Day-1 insights (`listIGUserMedia` + `listIGMediaInsights`)
 */
export const makeInstagramAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const credentialsLayer = MetaCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const mediaList = yield* runDistilled(
      "instagram",
      credentialsLayer,
      httpClient,
      listIGUserMedia({
        fields: [
          "id",
          "media_type",
          "caption",
          "permalink",
          "shortcode",
          "timestamp",
          "like_count",
          "comments_count",
        ],
        ig_user_id: credentials.externalAccountId,
        limit,
      }),
    );

    const items = mediaList.data ?? [];
    const nowMs = yield* Clock.currentTimeMillis;
    const fallbackPublishedAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

    return yield* Effect.forEach(
      items,
      (item) =>
        Effect.gen(function* () {
          const mediaId = item.id ?? "";
          if (mediaId.length === 0) {
            return null;
          }

          // Graph API v27.0: use unified `views`, never deprecated `impressions` / `plays` / `story_views`.
          const { failedMetricFields, rows: metricRows } = yield* readInsightRows({
            credentials: credentialsLayer,
            httpClient,
            metricFields: ["views", "reach", "saves", "shares"],
            platform: "instagram",
            request: Effect.map(
              listIGMediaInsights({
                ig_media_id: mediaId,
                metric: ["views", "reach", "saved", "shares"],
              }),
              ({ data }) => data ?? [],
            ),
          });

          return {
            caption: item.caption ?? null,
            clicks: null,
            comments: item.comments_count !== undefined ? Math.trunc(item.comments_count) : null,
            externalPostId: mediaId,
            failedMetricFields,
            impressions: null,
            likes: item.like_count !== undefined ? Math.trunc(item.like_count) : null,
            permalink: resolveInstagramPermalink(mediaId, item),
            platform: "instagram" as const,
            publishedAtIso: item.timestamp ?? fallbackPublishedAtIso,
            reach: readInsightNumber(metricRows, "reach"),
            saves: readInsightNumber(metricRows, "saved"),
            shares: readInsightNumber(metricRows, "shares"),
            source: "native" as const,
            views: readInsightNumber(metricRows, "views"),
          };
        }),
      { concurrency: 4 },
    ).pipe(Effect.map((rows) => rows.filter((row) => row !== null)));
  }),

  platform: "instagram",

  publish: Effect.fn(function* (input) {
    const firstMedia = input.media[0];
    if (firstMedia === undefined) {
      return yield* new SocialAdapterError({
        kind: "media_rejected",
        platform: "instagram",
        reason: "Instagram requires at least one image or video asset",
      });
    }

    yield* requireValidOptions(input);
    const collaborators = collaboratorsField(input.targetOptions);
    const reelFields = yield* reelFieldsOf(input);

    const credentials = MetaCredentials.fromAccessToken({
      accessToken: input.credentials.accessToken,
    });
    const igUserId = input.credentials.externalAccountId;
    const format =
      input.targetOptions.platform === "instagram"
        ? (input.targetOptions.format ?? "feed")
        : "feed";

    const pollContainer = (containerId: string) =>
      pollUntilReady<undefined>({
        label: `Instagram video container ${containerId}`,
        platform: "instagram",
        poll: () =>
          runPrePublishDistilled(
            "instagram",
            credentials,
            httpClient,
            getIGMedia({
              fields: ["id", "status_code"],
              ig_media_id: containerId,
            }),
          ).pipe(
            Effect.flatMap(
              (statusRes): Effect.Effect<PollStepResult<undefined>, SocialAdapterError> => {
                const code = Option.getOrUndefined(
                  Schema.decodeUnknownOption(Schema.Struct({ status_code: Schema.String }))(
                    statusRes,
                  ),
                )?.status_code;
                if (code === "FINISHED" || code === "PUBLISHED") {
                  return Effect.succeed({ _tag: "done", value: undefined });
                }
                if (code === "ERROR" || code === "EXPIRED") {
                  return Effect.fail(
                    new SocialAdapterError({
                      kind: "media_rejected",
                      platform: "instagram",
                      reason: `Instagram video container ${containerId} failed processing with status_code=${code}`,
                    }),
                  );
                }
                return Effect.succeed({ _tag: "pending" });
              },
            ),
          ),
      });

    let creationId: string | undefined;

    if (format === "story") {
      const isVideo = firstMedia.mimeType.startsWith("video/");
      const container = yield* runPrePublishDistilled(
        "instagram",
        credentials,
        httpClient,
        createIGUserMedia({
          ig_user_id: igUserId,
          ...(isVideo ? { video_url: firstMedia.url } : { image_url: firstMedia.url }),
          media_type: "STORIES",
        }),
      );

      creationId = container.id;
    } else if (input.media.length === 1 && firstMedia.mimeType.startsWith("video/")) {
      const shareToFeed =
        input.targetOptions.platform === "instagram"
          ? (input.targetOptions.shareToFeed ?? true)
          : true;
      const container = yield* runPrePublishDistilled(
        "instagram",
        credentials,
        httpClient,
        createIGUserMedia({
          caption: input.text,
          ig_user_id: igUserId,
          ...collaborators,
          media_type: "REELS",
          ...reelFields,
          share_to_feed: shareToFeed,
          video_url: firstMedia.url,
        }),
      );

      creationId = container.id;
    } else if (input.media.length > 1) {
      const childIds = yield* Effect.forEach(
        input.media,
        (item) => {
          const isVideo = item.mimeType.startsWith("video/");

          return runPrePublishDistilled(
            "instagram",
            credentials,
            httpClient,
            createIGUserMedia({
              ig_user_id: igUserId,
              ...(!isVideo && item.altText !== undefined ? { alt_text: item.altText } : {}),
              ...(isVideo ? { media_type: "VIDEO", video_url: item.url } : { image_url: item.url }),
              is_carousel_item: true,
            }),
          ).pipe(
            Effect.flatMap((child) => {
              const childId = child.id;
              if (childId === undefined || childId.length === 0) {
                return Effect.fail(
                  new SocialAdapterError({
                    kind: "media_rejected",
                    platform: "instagram",
                    reason: "Instagram carousel child container returned no id",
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
        "instagram",
        credentials,
        httpClient,
        createIGUserMedia({
          caption: input.text,
          children: childIds,
          ...collaborators,
          ig_user_id: igUserId,
          media_type: "CAROUSEL",
        }),
      );

      creationId = parent.id;
    } else {
      const container = yield* runPrePublishDistilled(
        "instagram",
        credentials,
        httpClient,
        createIGUserMedia({
          ...(firstMedia.altText !== undefined ? { alt_text: firstMedia.altText } : {}),
          caption: input.text,
          ...collaborators,
          ig_user_id: igUserId,
          image_url: firstMedia.url,
        }),
      );

      creationId = container.id;
    }

    if (creationId === undefined || creationId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "media_rejected",
        platform: "instagram",
        reason: "Instagram container creation returned no creation_id",
      });
    }

    // Video/Reels/carousel-with-video containers process asynchronously on Meta Graph API.
    const hasVideo = input.media.some((item) => item.mimeType.startsWith("video/"));
    if (hasVideo) {
      yield* pollContainer(creationId);
    }

    const published = yield* runDistilled(
      "instagram",
      credentials,
      httpClient,
      createIGUserMediaPublish({
        creation_id: creationId,
        ig_user_id: igUserId,
      }).pipe(MetaRetry.none),
    );

    const mediaId = published.id;
    if (mediaId === undefined || mediaId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "network_error",
        platform: "instagram",
        reason: "Instagram media_publish returned no media id",
      });
    }

    let firstCommentId: string | undefined;
    const warnings: string[] = [];
    const trimmedFirstComment = input.firstComment?.trim();

    if (trimmedFirstComment !== undefined && trimmedFirstComment.length > 0) {
      if (format === "story") {
        warnings.push(
          "Instagram Stories do not support scheduled first comments; skipped first comment.",
        );
      } else {
        const commentExit = yield* runDistilled(
          "instagram",
          credentials,
          httpClient,
          createIGMediaComments({
            ig_media_id: mediaId,
            message: trimmedFirstComment,
          }).pipe(MetaRetry.none),
        ).pipe(Effect.result);

        if (commentExit._tag === "Success") {
          if (commentExit.success.id !== undefined && commentExit.success.id.length > 0) {
            firstCommentId = commentExit.success.id;
          } else {
            warnings.push(
              "Post published to Instagram, but optional first comment response did not include a comment id.",
            );
          }
        } else {
          warnings.push(
            `Post published to Instagram, but optional first comment failed: ${commentExit.failure.reason}`,
          );
        }
      }
    }

    const maybeMediaDetails = yield* getIGMedia({
      fields: ["id", "permalink", "shortcode"],
      ig_media_id: mediaId,
    }).pipe(
      MetaRetry.none,
      Effect.provide(credentials),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.option,
    );
    const permalink = resolveInstagramPermalink(mediaId, Option.getOrUndefined(maybeMediaDetails));

    return {
      externalPostId: mediaId,
      ...(firstCommentId !== undefined ? { firstCommentId } : {}),
      liveVerified: true,
      mode: "direct" as const,
      permalink,
      platform: "instagram" as const,
      threadIds: [mediaId],
      warnings,
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId) {
    const credentialsLayer = MetaCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const media = yield* runDistilled(
      "instagram",
      credentialsLayer,
      httpClient,
      getIGMedia({
        fields: ["id", "permalink", "shortcode", "media_type"],
        ig_media_id: externalPostId,
      }),
    );

    const ok = media.id === externalPostId;

    return {
      externalPostId,
      permalink: resolveInstagramPermalink(externalPostId, media),
      platform: "instagram" as const,
      publiclyVisible: ok,
      verified: ok,
    };
  }),
});
