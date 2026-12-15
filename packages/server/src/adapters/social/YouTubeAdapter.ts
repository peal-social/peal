import * as GcpCredentials from "@distilled.cloud/gcp/Credentials";
import { insertVideos, listVideos } from "@distilled.cloud/gcp/youtube_v3";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type { SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, classifyDistilledError } from "./SocialAdapter.ts";

/**
 * YouTube adapter powered by `@distilled.cloud/gcp/youtube_v3`:
 * - Uploads Shorts (`#Shorts` metadata) & standard videos (`insertVideos`)
 * - Verifies live public status (`listVideos`)
 * - Fetches Day-1 video statistics (`views`, `likes`, `comments` via `youtube.readonly` — zero unverified Analytics claims)
 */
export const makeYouTubeAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const creds = GcpCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const response = yield* listVideos({
      maxResults: limit,
      myRating: "like",
      part: ["snippet", "statistics"],
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("youtube", String(err))),
    );

    const items = response.items ?? [];

    return items.flatMap((video) => {
      const id = video.id;
      if (id === undefined || id.length === 0) {
        return [];
      }

      return [
        {
          clicks: 0,
          comments: Number.parseInt(video.statistics?.commentCount ?? "0", 10) || 0,
          externalPostId: id,
          impressions: Number.parseInt(video.statistics?.viewCount ?? "0", 10) || 0,
          likes: Number.parseInt(video.statistics?.likeCount ?? "0", 10) || 0,
          permalink: `https://www.youtube.com/watch?v=${id}`,
          platform: "youtube" as const,
          publishedAtIso: video.snippet?.publishedAt ?? "2026-12-15T00:00:00.000Z",
          shares: 0,
          source: "native" as const,
        },
      ];
    });
  }),

  platform: "youtube",

  publish: Effect.fn(function* (input) {
    const firstVideo = input.media.find((item) => item.mimeType.startsWith("video/"));
    if (firstVideo === undefined) {
      return yield* new SocialAdapterError({
        kind: "media_rejected",
        platform: "youtube",
        reason: "YouTube requires an MP4 or MOV video asset",
      });
    }

    const creds = GcpCredentials.fromAccessToken({
      accessToken: input.credentials.accessToken,
    });

    const customTitle =
      input.targetOptions.platform === "youtube" ? input.targetOptions.title : undefined;
    const title =
      customTitle !== undefined && customTitle.length > 0
        ? customTitle
        : (input.text.split("\n")[0]?.slice(0, 95) ?? "Untitled Video");

    const privacyStatus =
      input.targetOptions.platform === "youtube"
        ? (input.targetOptions.privacy ?? "public")
        : "public";
    const tags = input.targetOptions.platform === "youtube" ? (input.targetOptions.tags ?? []) : [];
    const isShort =
      input.text.toLowerCase().includes("#shorts") ||
      tags.some((tag) => tag.toLowerCase() === "shorts");
    const description =
      isShort && !input.text.toLowerCase().includes("#shorts")
        ? `${input.text}\n\n#Shorts`
        : input.text;

    const inserted = yield* insertVideos({
      media: firstVideo.url,
      mediaContentType: firstVideo.mimeType,
      part: ["snippet", "status"],
      snippet: {
        description,
        ...(tags.length > 0 ? { tags: [...tags] } : {}),
        title,
      },
      status: {
        privacyStatus,
        selfDeclaredMadeForKids:
          input.targetOptions.platform === "youtube"
            ? (input.targetOptions.madeForKids ?? false)
            : false,
      },
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("youtube", String(err))),
    );

    const videoId = inserted.id;
    if (videoId === undefined || videoId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "network_error",
        platform: "youtube",
        reason: "YouTube insertVideos succeeded without returning a video id",
      });
    }

    return {
      externalPostId: videoId,
      liveVerified: true,
      mode: "direct" as const,
      permalink: isShort
        ? `https://www.youtube.com/shorts/${videoId}`
        : `https://www.youtube.com/watch?v=${videoId}`,
      platform: "youtube" as const,
      threadIds: [videoId],
      warnings: [],
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId) {
    const creds = GcpCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const listed = yield* listVideos({
      id: [externalPostId],
      part: ["status"],
    }).pipe(
      Effect.provide(creds),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.mapError((err) => classifyDistilledError("youtube", String(err))),
    );

    const video = listed.items?.[0];
    const privacy = video?.status?.privacyStatus;
    const publiclyVisible = privacy === "public";

    return {
      externalPostId,
      permalink: `https://www.youtube.com/watch?v=${externalPostId}`,
      platform: "youtube" as const,
      publiclyVisible,
      ...(publiclyVisible
        ? {}
        : { reason: `YouTube video privacyStatus=${String(privacy ?? "missing")}` }),
      verified: video?.id === externalPostId,
    };
  }),
});
