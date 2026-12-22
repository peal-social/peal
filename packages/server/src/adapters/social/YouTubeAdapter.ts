import * as GcpCredentials from "@distilled.cloud/gcp/Credentials";
import * as GcpRetry from "@distilled.cloud/gcp/Retry";
import {
  insertCommentThreads,
  insertVideos,
  listChannels,
  listPlaylistItems,
  listVideos,
} from "@distilled.cloud/gcp/youtube_v3";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import { fetchMediaBytes } from "./MediaFetch.ts";
import type { SocialPlatformAdapter } from "./SocialAdapter.ts";
import { SocialAdapterError, runDistilled } from "./SocialAdapter.ts";

const publishYouTubeFirstComment = (input: {
  readonly creds: ReturnType<typeof GcpCredentials.fromAccessToken>;
  readonly firstComment: string | undefined;
  readonly httpClient: HttpClient.HttpClient;
  readonly madeForKids: boolean;
  readonly privacyStatus: "private" | "public" | "unlisted";
  readonly videoId: string;
}): Effect.Effect<{
  readonly firstCommentId?: string;
  readonly warnings: readonly string[];
}> =>
  Effect.gen(function* () {
    const firstCommentText = input.firstComment?.trim();
    if (firstCommentText === undefined || firstCommentText.length === 0) {
      return { warnings: [] };
    }

    if (input.privacyStatus === "private" || input.madeForKids) {
      return {
        warnings: [
          "First comment skipped: YouTube does not allow comments on private videos or videos made for kids.",
        ],
      };
    }

    const commentExit = yield* runDistilled(
      "youtube",
      input.creds,
      input.httpClient,
      insertCommentThreads({
        part: ["snippet"],
        snippet: {
          topLevelComment: {
            snippet: {
              textOriginal: firstCommentText,
            },
          },
          videoId: input.videoId,
        },
      }).pipe(GcpRetry.none),
    ).pipe(Effect.result);

    if (commentExit._tag === "Success") {
      const commentId = commentExit.success.snippet?.topLevelComment?.id ?? commentExit.success.id;
      return {
        ...(commentId !== undefined ? { firstCommentId: commentId } : {}),
        warnings: [],
      };
    }

    return {
      warnings: [
        `Video published to YouTube, but optional first comment failed: ${commentExit.failure.reason}`,
      ],
    };
  });

/**
 * YouTube adapter powered by `@distilled.cloud/gcp/youtube_v3`:
 * - Uploads Shorts (`#Shorts` metadata) & standard videos (`insertVideos` via `youtube.upload`)
 * - Posts an optional human-approved first comment (`insertCommentThreads` via `youtube.force-ssl`)
 * - Verifies live public status (`listVideos` via `youtube.readonly`)
 * - Fetches Day-1 video statistics (`views`, `likes`, `comments` via `youtube.readonly` — zero unverified Analytics claims)
 */
export const makeYouTubeAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20) {
    const creds = GcpCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const channels = yield* runDistilled(
      "youtube",
      creds,
      httpClient,
      listChannels({
        ...(credentials.externalAccountId.startsWith("UC")
          ? { id: [credentials.externalAccountId] }
          : { mine: true }),
        part: ["contentDetails"],
      }),
    );

    const uploadsPlaylistId = channels.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;

    if (uploadsPlaylistId === undefined || uploadsPlaylistId.length === 0) {
      return [];
    }

    const playlistItems = yield* runDistilled(
      "youtube",
      creds,
      httpClient,
      listPlaylistItems({
        maxResults: limit,
        part: ["contentDetails"],
        playlistId: uploadsPlaylistId,
      }),
    );

    const videoIds = (playlistItems.items ?? [])
      .map((item) => item.contentDetails?.videoId)
      .filter((id): id is string => id !== undefined && id.length > 0);

    if (videoIds.length === 0) {
      return [];
    }

    const response = yield* runDistilled(
      "youtube",
      creds,
      httpClient,
      listVideos({
        id: videoIds,
        maxResults: limit,
        part: ["snippet", "statistics"],
      }),
    );

    const items = response.items ?? [];
    const nowMs = yield* Clock.currentTimeMillis;
    const fallbackPublishedAtIso = DateTime.formatIso(DateTime.makeUnsafe(nowMs));

    return items.flatMap((video) => {
      const id = video.id;

      if (id === undefined || id.length === 0) {
        return [];
      }

      const parseStat = (raw: string | undefined): number | null => {
        if (raw === undefined) {
          return null;
        }
        const parsed = Number.parseInt(raw, 10);

        return Number.isNaN(parsed) ? null : parsed;
      };

      return [
        {
          clicks: null,
          comments: parseStat(video.statistics?.commentCount),
          externalPostId: id,
          impressions: null,
          likes: parseStat(video.statistics?.likeCount),
          permalink: `https://www.youtube.com/watch?v=${id}`,
          platform: "youtube" as const,
          publishedAtIso: video.snippet?.publishedAt ?? fallbackPublishedAtIso,
          reach: null,
          saves: null,
          shares: null,
          source: "native" as const,
          views: parseStat(video.statistics?.viewCount),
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
      input.targetOptions.platform === "youtube" ? input.targetOptions.title?.trim() : undefined;
    const firstLine = input.text.trim().split("\n")[0]?.trim().slice(0, 95) ?? "";
    let title = "Untitled Video";
    if (customTitle !== undefined && customTitle.length > 0) {
      title = customTitle;
    } else if (firstLine.length > 0) {
      title = firstLine;
    }

    const privacyStatus =
      input.targetOptions.platform === "youtube"
        ? (input.targetOptions.privacy ?? "public")
        : "public";
    const madeForKids =
      input.targetOptions.platform === "youtube"
        ? (input.targetOptions.madeForKids ?? false)
        : false;
    const tags = input.targetOptions.platform === "youtube" ? (input.targetOptions.tags ?? []) : [];
    const isShort =
      input.text.toLowerCase().includes("#shorts") ||
      tags.some((tag) => tag.toLowerCase() === "shorts");
    const description =
      isShort && !input.text.toLowerCase().includes("#shorts")
        ? `${input.text}\n\n#Shorts`
        : input.text;

    const videoBytes = yield* fetchMediaBytes(
      httpClient,
      "youtube",
      firstVideo.url,
      input.workspaceId !== undefined ? { expectedWorkspaceId: input.workspaceId } : undefined,
    );

    const inserted = yield* runDistilled(
      "youtube",
      creds,
      httpClient,
      insertVideos({
        media: videoBytes,
        mediaContentType: firstVideo.mimeType,
        part: ["snippet", "status"],
        snippet: {
          description,
          ...(tags.length > 0 ? { tags: [...tags] } : {}),
          title,
        },
        status: {
          privacyStatus,
          selfDeclaredMadeForKids: madeForKids,
        },
      }).pipe(GcpRetry.none),
    );

    const videoId = inserted.id;
    if (videoId === undefined || videoId.length === 0) {
      return yield* new SocialAdapterError({
        kind: "network_error",
        platform: "youtube",
        reason: "YouTube insertVideos succeeded without returning a video id",
      });
    }

    const { firstCommentId, warnings } = yield* publishYouTubeFirstComment({
      creds,
      firstComment: input.firstComment,
      httpClient,
      madeForKids,
      privacyStatus,
      videoId,
    });

    return {
      externalPostId: videoId,
      ...(firstCommentId !== undefined ? { firstCommentId } : {}),
      liveVerified: true,
      mode: "direct" as const,
      permalink: isShort
        ? `https://www.youtube.com/shorts/${videoId}`
        : `https://www.youtube.com/watch?v=${videoId}`,
      platform: "youtube" as const,
      threadIds: [videoId],
      warnings,
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId, options) {
    const creds = GcpCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const listed = yield* runDistilled(
      "youtube",
      creds,
      httpClient,
      listVideos({
        id: [externalPostId],
        part: ["status"],
      }),
    );

    const video = listed.items?.[0];
    const verified = video?.id === externalPostId;
    const privacy = video?.status?.privacyStatus;
    const expectedPrivacy =
      options?.targetOptions?.platform === "youtube"
        ? (options.targetOptions.privacy ?? "public")
        : "public";
    const publiclyVisible = verified && privacy === "public";
    const matchesExpectedVisibility = verified && privacy === expectedPrivacy;

    return {
      externalPostId,
      matchesExpectedVisibility,
      permalink: `https://www.youtube.com/watch?v=${externalPostId}`,
      platform: "youtube" as const,
      publiclyVisible,
      ...(matchesExpectedVisibility
        ? {}
        : {
            reason: `YouTube video privacyStatus=${String(privacy ?? "missing")} (expected ${expectedPrivacy})`,
          }),
      verified,
    };
  }),
});
