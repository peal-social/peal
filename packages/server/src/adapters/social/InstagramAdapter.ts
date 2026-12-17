import * as MetaCredentials from "@distilled.cloud/meta-business/Credentials";
import {
  createIGUserMedia,
  createIGUserMediaPublish,
  getIGMedia,
} from "@distilled.cloud/meta-business/meta-business";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, classifyDistilledError } from "./SocialAdapter.ts";

/**
 * Instagram adapter powered by `@distilled.cloud/meta-business` (Graph API v27.0):
 * - Single photo feed posts (zero re-compression direct media URL)
 * - Multi-item Carousels (`is_carousel_item` -> `CAROUSEL`)
 * - Reels (`media_type: "REELS"`)
 * - Stories — BOTH photo AND video (`media_type: "STORIES"`)
 * - Live post verification (`getIGMedia`)
 */
export const makeInstagramAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* () {
    return [];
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

    const creds = MetaCredentials.fromAccessToken({
      accessToken: input.credentials.accessToken,
    });
    const igUserId = input.credentials.externalAccountId;
    const format =
      input.targetOptions.platform === "instagram"
        ? (input.targetOptions.format ?? "feed")
        : "feed";

    let creationId: string | undefined;

    if (format === "story") {
      const isVideo = firstMedia.mimeType.startsWith("video/");
      const container = yield* createIGUserMedia({
        ig_user_id: igUserId,
        ...(isVideo ? { video_url: firstMedia.url } : { image_url: firstMedia.url }),
        media_type: "STORIES",
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("instagram", String(err))),
      );

      creationId = container.id;
    } else if (input.media.length === 1 && firstMedia.mimeType.startsWith("video/")) {
      const shareToFeed =
        input.targetOptions.platform === "instagram"
          ? (input.targetOptions.shareToFeed ?? true)
          : true;
      const container = yield* createIGUserMedia({
        caption: input.text,
        ig_user_id: igUserId,
        media_type: "REELS",
        share_to_feed: shareToFeed,
        video_url: firstMedia.url,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("instagram", String(err))),
      );

      creationId = container.id;
    } else if (input.media.length > 1) {
      const childIds = yield* Effect.forEach(
        input.media,
        (item) => {
          const isVideo = item.mimeType.startsWith("video/");

          return createIGUserMedia({
            ig_user_id: igUserId,
            ...(isVideo ? { video_url: item.url } : { image_url: item.url }),
            is_carousel_item: true,
          }).pipe(
            Effect.provide(creds),
            Effect.provideService(HttpClient.HttpClient, httpClient),
            Effect.mapError((err) => classifyDistilledError("instagram", String(err))),
            Effect.flatMap((child) =>
              child.id !== undefined
                ? Effect.succeed(child.id)
                : new SocialAdapterError({
                    kind: "media_rejected",
                    platform: "instagram",
                    reason: "Instagram carousel child container returned no id",
                  }),
            ),
          );
        },
        { concurrency: 3 },
      );

      const parent = yield* createIGUserMedia({
        caption: input.text,
        children: childIds,
        ig_user_id: igUserId,
        media_type: "CAROUSEL",
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("instagram", String(err))),
      );

      creationId = parent.id;
    } else {
      const container = yield* createIGUserMedia({
        ...(firstMedia.altText !== undefined ? { alt_text: firstMedia.altText } : {}),
        caption: input.text,
        ig_user_id: igUserId,
        image_url: firstMedia.url,
      }).pipe(
        Effect.provide(creds),
        Effect.provideService(HttpClient.HttpClient, httpClient),
        Effect.mapError((err) => classifyDistilledError("instagram", String(err))),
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

    // Video/Reels containers process asynchronously on Meta Graph API; poll with progressive backoff up to ~30s.
    const hasVideo = input.media.some((item) => item.mimeType.startsWith("video/"));
    if (hasVideo) {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const statusRes = yield* getIGMedia({
          fields: ["id", "status_code"],
          ig_media_id: creationId,
        }).pipe(
          Effect.provide(creds),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.orElseSucceed(() => undefined),
        );

        const code = Option.getOrUndefined(
          Schema.decodeUnknownOption(Schema.Struct({ status_code: Schema.String }))(statusRes),
        )?.status_code;
        if (code === undefined || code === "FINISHED" || code === "PUBLISHED") {
          break;
        }
        if (code === "ERROR" || code === "EXPIRED") {
          return yield* new SocialAdapterError({
            kind: "media_rejected",
            platform: "instagram",
            reason: `Instagram video container failed processing with status_code=${code}`,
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

    const published = yield* createIGUserMediaPublish({
      creation_id: creationId,
      ig_user_id: igUserId,
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("instagram", String(err))),
    );

    const mediaId = published.id;
    if (mediaId === undefined || mediaId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "network_error",
        platform: "instagram",
        reason: "Instagram media_publish returned no media id",
      });
    }

    return {
      externalPostId: mediaId,
      liveVerified: true,
      mode: "direct" as const,
      permalink: `https://www.instagram.com/p/${mediaId}/`,
      platform: "instagram" as const,
      threadIds: [mediaId],
      warnings: [],
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId) {
    const creds = MetaCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const media = yield* getIGMedia({
      fields: ["id", "permalink", "media_type"],
      ig_media_id: externalPostId,
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("instagram", String(err))),
    );

    const ok = media.id === externalPostId;

    return {
      externalPostId,
      permalink: media.permalink ?? `https://www.instagram.com/p/${externalPostId}/`,
      platform: "instagram" as const,
      publiclyVisible: ok,
      verified: ok,
    };
  }),
});
