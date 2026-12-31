import * as MetaCredentials from "@distilled.cloud/meta-business/Credentials";
import type { PagePost } from "@distilled.cloud/meta-business/meta-business";
import {
  createPageFeed,
  createPagePhotos,
  createPagePhotoStories,
  createPagePostComments,
  createPageVideoReels,
  createPageVideos,
  createPageVideoStories,
  getPagePost,
  listPagePostInsights,
  listPagePublishedPosts,
} from "@distilled.cloud/meta-business/meta-business";
import * as MetaRetry from "@distilled.cloud/meta-business/Retry";
import { uploadPageVideo } from "@distilled.cloud/meta-business/Upload";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import type * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type {
  PublishPostInput,
  SocialMediaAttachment,
  SocialPlatformAdapter,
} from "./SocialAdapter.ts";
import {
  SocialAdapterError,
  readInsightRows,
  runDistilled,
  runPrePublishDistilled,
} from "./SocialAdapter.ts";

interface FormatPublishInput {
  readonly creds: ReturnType<typeof MetaCredentials.fromAccessToken>;
  readonly httpClient: HttpClient.HttpClient;
  readonly input: PublishPostInput;
  /** Waits longer than `httpClient`: Facebook answers once it has read the whole video. */
  readonly uploadClient: HttpClient.HttpClient;
}

const UploadStartedSchema = Schema.Struct({ video_id: Schema.NonEmptyString });

type StoryAnswer = Effect.Success<
  ReturnType<typeof createPagePhotoStories> | ReturnType<typeof createPageVideoStories>
>;

const PostIdSchema = Schema.Struct({ post_id: Schema.Union([Schema.String, Schema.Finite]) });

/** The id in the answer to a published story, or an empty string without one. */
const storyPostId = (answer: StoryAnswer): string =>
  Option.match(Schema.decodeUnknownOption(PostIdSchema)(answer), {
    onNone: () => "",
    onSome: (decoded) => String(decoded.post_id),
  });

const onlyFileOf = (
  { media }: PublishPostInput,
  format: "reel" | "story",
): Effect.Effect<SocialMediaAttachment, SocialAdapterError> => {
  const [file] = media;
  const isVideo = file?.mimeType.startsWith("video/") === true;
  const isImage = file?.mimeType.startsWith("image/") === true;

  return file !== undefined && media.length === 1 && (isVideo || (isImage && format === "story"))
    ? Effect.succeed(file)
    : Effect.fail(
        new SocialAdapterError({
          kind: "media_rejected",
          platform: "facebook",
          reason:
            format === "reel"
              ? "A Facebook reel needs exactly one video"
              : "A Facebook story needs exactly one image or video",
        }),
      );
};

/** Opens an upload on the Page and lets Facebook read the video. Nothing is public yet. */
const uploadVideoFor = (
  format: "reel" | "story",
  file: SocialMediaAttachment,
  { creds, httpClient, input, uploadClient }: FormatPublishInput,
): Effect.Effect<string, SocialAdapterError> =>
  Effect.gen(function* () {
    const start = { page_id: input.credentials.externalAccountId, upload_phase: "start" };
    const started: object = yield* format === "reel"
      ? runPrePublishDistilled("facebook", creds, httpClient, createPageVideoReels(start))
      : runPrePublishDistilled("facebook", creds, httpClient, createPageVideoStories(start));
    const { video_id: videoId } = yield* Schema.decodeUnknownEffect(UploadStartedSchema)(
      started,
    ).pipe(
      Effect.mapError(
        () =>
          new SocialAdapterError({
            kind: "pre_publish_error",
            platform: "facebook",
            reason: "Facebook opened a video upload without a video id",
          }),
      ),
    );
    const { success } = yield* runPrePublishDistilled(
      "facebook",
      creds,
      uploadClient,
      uploadPageVideo({ file_url: file.url, video_id: videoId }),
    );
    if (!success) {
      return yield* new SocialAdapterError({
        kind: "pre_publish_error",
        platform: "facebook",
        reason: "Facebook could not read the video from its address",
      });
    }

    return videoId;
  });

/** Publishes a story, which Facebook shows for a day and without the post's text. */
const publishStory = (context: FormatPublishInput): Effect.Effect<string, SocialAdapterError> =>
  Effect.gen(function* () {
    const { creds, httpClient, input } = context;
    const pageId = input.credentials.externalAccountId;
    const file = yield* onlyFileOf(input, "story");

    if (file.mimeType.startsWith("video/")) {
      const videoId = yield* uploadVideoFor("story", file, context);
      const answer = yield* runDistilled(
        "facebook",
        creds,
        httpClient,
        createPageVideoStories({
          page_id: pageId,
          upload_phase: "finish",
          video_id: videoId,
        }).pipe(MetaRetry.none),
      );

      return storyPostId(answer);
    }

    const photo = yield* runPrePublishDistilled(
      "facebook",
      creds,
      httpClient,
      createPagePhotos({ page_id: pageId, published: false, url: file.url }),
    );
    if (photo.id === undefined || photo.id.length === 0) {
      return yield* new SocialAdapterError({
        kind: "pre_publish_error",
        platform: "facebook",
        reason: "Facebook unpublished photo upload returned no photo id",
      });
    }
    const answer = yield* runDistilled(
      "facebook",
      creds,
      httpClient,
      createPagePhotoStories({ page_id: pageId, photo_id: photo.id }).pipe(MetaRetry.none),
    );

    return storyPostId(answer);
  });

/** Publishes a reel. Facebook names no post for it, so the video's id stands for the post. */
const publishReel = (
  context: FormatPublishInput,
  videoTitle: string | undefined,
): Effect.Effect<string, SocialAdapterError> =>
  Effect.gen(function* () {
    const { creds, httpClient, input } = context;
    const file = yield* onlyFileOf(input, "reel");
    const videoId = yield* uploadVideoFor("reel", file, context);
    const { success } = yield* runDistilled(
      "facebook",
      creds,
      httpClient,
      createPageVideoReels({
        description: input.text,
        page_id: input.credentials.externalAccountId,
        ...(videoTitle !== undefined && videoTitle.length > 0 ? { title: videoTitle } : {}),
        upload_phase: "finish",
        video_id: videoId,
        video_state: "PUBLISHED",
      }).pipe(MetaRetry.none),
    );

    return success === true ? videoId : "";
  });

/** Publishes text, a link, photos or one video in the Page's feed. */
const publishFeed = (
  { creds, httpClient, input }: FormatPublishInput,
  videoTitle: string | undefined,
): Effect.Effect<string, SocialAdapterError> =>
  Effect.gen(function* () {
    const pageId = input.credentials.externalAccountId;
    const videoAsset = input.media.find((item) => item.mimeType.startsWith("video/"));
    const imageAssets = input.media.filter((item) => item.mimeType.startsWith("image/"));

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

      return createdVideo.id ?? "";
    }
    if (imageAssets.length > 1) {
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

      return yield* publishFeedPost({
        attached_media: stagedPhotoIds.map((mediaFbid) => ({ media_fbid: mediaFbid })),
        message: input.text,
        page_id: pageId,
        published: true,
      });
    }
    if (imageAssets.length === 1 && imageAssets[0] !== undefined) {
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

      return createdPhoto.id ?? "";
    }
    const linkUrl = input.linkCard?.url;
    return yield* publishFeedPost({
      ...(linkUrl !== undefined ? { link: linkUrl } : {}),
      message: input.text,
      page_id: pageId,
      published: true,
    });
  });

/** Adds the first comment. The post is live by then, so a comment that fails is a warning. */
const addFirstComment = (
  { creds, httpClient, input }: FormatPublishInput,
  postId: string,
  format: "feed" | "reel" | "story",
): Effect.Effect<{
  readonly firstCommentId?: string | undefined;
  readonly warnings: readonly string[];
}> => {
  const message = input.firstComment?.trim() ?? "";
  if (message.length === 0) {
    return Effect.succeed({ warnings: [] });
  }
  if (format === "story") {
    return Effect.succeed({
      warnings: ["Facebook stories don't take comments, so Peal left out the first comment."],
    });
  }

  return runDistilled(
    "facebook",
    creds,
    httpClient,
    createPagePostComments({ message, page_post_id: postId }).pipe(MetaRetry.none),
  ).pipe(
    Effect.match({
      onFailure: ({ reason }) => ({
        warnings: [`Post published to Facebook, but optional first comment failed: ${reason}`],
      }),
      onSuccess: ({ id }) => ({ firstCommentId: id, warnings: [] }),
    }),
  );
};

/** Publishes the post in its format, and gives its id. */
const publishInFormat = (
  context: FormatPublishInput,
  format: "feed" | "reel" | "story",
  videoTitle: string | undefined,
): Effect.Effect<string, SocialAdapterError> => {
  if (format === "story") {
    return publishStory(context);
  }

  return format === "reel" ? publishReel(context, videoTitle) : publishFeed(context, videoTitle);
};

const SummarySchema = Schema.Struct({
  summary: Schema.Struct({ total_count: Schema.Finite }),
});

const CommentsSummarySchema = Schema.Struct({
  comments: SummarySchema,
});

const ReactionsSummarySchema = Schema.Struct({
  reactions: SummarySchema,
});

/** The SDK's post type lacks both summaries, though Facebook sends them when asked. */
const summaryCountOf = (post: PagePost, edge: "comments" | "reactions"): number | null => {
  const maybeSummary =
    edge === "comments"
      ? Option.map(
          Schema.decodeUnknownOption(CommentsSummarySchema)(post),
          ({ comments }) => comments.summary.total_count,
        )
      : Option.map(
          Schema.decodeUnknownOption(ReactionsSummarySchema)(post),
          ({ reactions }) => reactions.summary.total_count,
        );

  return pipe(
    maybeSummary,
    Option.map((count) => Math.max(0, Math.trunc(count))),
    Option.getOrNull,
  );
};

/**
 * Facebook Pages adapter powered by `@distilled.cloud/meta-business` (Graph API v27.0):
 * - Publishes native photos (`createPagePhotos`), multi-photo posts (`createPagePhotos` with `published: false` -> `createPageFeed` with `attached_media`), native videos (`createPageVideos`), and feed/link posts (`createPageFeed`)
 * - Publishes stories (`createPagePhotoStories`, `createPageVideoStories`) and reels (`createPageVideoReels`), with videos read by Facebook from their address (`uploadPageVideo`)
 * - Verifies live post availability (`getPagePost`)
 * - Syncs Day-1 organic insights (`listPagePublishedPosts` + `listPagePostInsights`) using `post_media_view`
 */
export const makeFacebookAdapter = (
  httpClient: HttpClient.HttpClient,
  uploadClient: HttpClient.HttpClient = httpClient,
): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const credentialsLayer = MetaCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const list = yield* runDistilled(
      "facebook",
      credentialsLayer,
      httpClient,
      listPagePublishedPosts({
        fields: [
          "id",
          "message",
          "permalink_url",
          "created_time",
          "shares",
          "reactions.summary(total_count).limit(0)",
          "comments.summary(total_count).limit(0)",
        ],
        limit,
        page_id: credentials.externalAccountId,
      }),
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
          const { failedMetricFields, rows: metricRows } = yield* readInsightRows({
            credentials: credentialsLayer,
            httpClient,
            metricFields: ["views", "reach", "clicks"],
            platform: "facebook",
            request: Effect.map(
              listPagePostInsights({
                metric: ["post_media_view", "post_total_media_view_unique", "post_clicks"],
                page_post_id: postId,
              }),
              ({ data }) => data ?? [],
            ),
          });
          const pick = (name: string): number | null => {
            const value = metricRows.find((metric) => metric.name === name)?.values?.[0]?.value;

            return Schema.is(Schema.Finite)(value) ? Math.max(0, Math.trunc(value)) : null;
          };

          const rawShares = post.shares;
          const shareCount =
            rawShares !== undefined && Schema.is(Schema.Finite)(rawShares["count"])
              ? Math.trunc(rawShares["count"])
              : null;

          return {
            caption: post.message ?? null,
            clicks: pick("post_clicks"),
            comments: summaryCountOf(post, "comments"),
            externalPostId: postId,
            failedMetricFields,
            impressions: null,
            likes: summaryCountOf(post, "reactions"),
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
    const credentials = MetaCredentials.fromAccessToken({
      accessToken: input.credentials.accessToken,
    });
    const targetOptions = input.targetOptions.platform === "facebook" ? input.targetOptions : null;
    const format = targetOptions?.format ?? "feed";
    const context = { creds: credentials, httpClient, input, uploadClient };
    const postId = yield* publishInFormat(context, format, targetOptions?.videoTitle?.trim());

    if (postId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "network_error",
        platform: "facebook",
        reason: "Facebook Page publish returned no post id",
      });
    }

    const { firstCommentId, warnings } = yield* addFirstComment(context, postId, format);

    return {
      externalPostId: postId,
      ...(firstCommentId !== undefined ? { firstCommentId } : {}),
      liveVerified: true,
      mode: "direct" as const,
      permalink: `https://www.facebook.com/${format === "reel" ? "reel/" : ""}${postId}`,
      platform: "facebook" as const,
      threadIds: [postId],
      warnings,
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId) {
    const credentialsLayer = MetaCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const post = yield* runDistilled(
      "facebook",
      credentialsLayer,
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
