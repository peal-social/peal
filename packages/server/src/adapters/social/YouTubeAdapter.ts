import * as GcpCredentials from "@distilled.cloud/gcp/Credentials";
import * as GcpRetry from "@distilled.cloud/gcp/Retry";
import {
  insertCommentThreads,
  insertVideos,
  listChannels,
  listPlaylistItems,
  listVideos,
  setThumbnails,
} from "@distilled.cloud/gcp/youtube_v3";
import { youTubeRecordingTime } from "@peal/shared/PostText";
import { maxYouTubeThumbnailByteSize, youTubeThumbnailTypes } from "@peal/shared/TargetOptions";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import { fetchMediaBytes } from "./MediaFetch.ts";
import type { PublishPostInput, SocialPlatformAdapter } from "./SocialAdapter.ts";
import { requireValidOptions, SocialAdapterError, runDistilled } from "./SocialAdapter.ts";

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

/** The request fields of a video's YouTube options, apart from title, tags and audience. */
const youTubeVideoFields = (targetOptions: PublishPostInput["targetOptions"]) => {
  if (targetOptions.platform !== "youtube") {
    return { query: {}, recordingDate: undefined, snippet: {}, status: {} };
  }

  return {
    query:
      targetOptions.notifySubscribers !== undefined
        ? { notifySubscribers: targetOptions.notifySubscribers }
        : {},
    recordingDate:
      targetOptions.recordingDate !== undefined
        ? youTubeRecordingTime(targetOptions.recordingDate)
        : undefined,
    snippet: {
      ...(targetOptions.categoryId !== undefined ? { categoryId: targetOptions.categoryId } : {}),
      ...(targetOptions.defaultLanguage !== undefined
        ? { defaultLanguage: targetOptions.defaultLanguage }
        : {}),
    },
    status: {
      ...(targetOptions.containsSyntheticMedia !== undefined
        ? { containsSyntheticMedia: targetOptions.containsSyntheticMedia }
        : {}),
      ...(targetOptions.embeddable !== undefined ? { embeddable: targetOptions.embeddable } : {}),
      ...(targetOptions.license !== undefined ? { license: targetOptions.license } : {}),
      ...(targetOptions.publicStatsViewable !== undefined
        ? { publicStatsViewable: targetOptions.publicStatsViewable }
        : {}),
    },
  };
};

const thumbnailTypes: readonly string[] = youTubeThumbnailTypes;

/** Downloads the thumbnail before the video goes up, so a bad file stops the post while it can. */
const loadThumbnail = (
  httpClient: HttpClient.HttpClient,
  { coverMedia, workspaceId }: PublishPostInput,
) =>
  Effect.gen(function* () {
    if (coverMedia === undefined) {
      return undefined;
    }
    if (!thumbnailTypes.includes(coverMedia.mimeType)) {
      return yield* new SocialAdapterError({
        kind: "media_rejected",
        platform: "youtube",
        reason: "A YouTube thumbnail must be a JPEG or PNG image",
      });
    }
    const bytes = yield* fetchMediaBytes(httpClient, "youtube", coverMedia.url, {
      ...(workspaceId !== undefined ? { expectedWorkspaceId: workspaceId } : {}),
      maxBytes: maxYouTubeThumbnailByteSize,
    });

    return { bytes, mimeType: coverMedia.mimeType };
  });

/** Sets the thumbnail of an uploaded video. The video is out by then, so a failure is a warning. */
const setYouTubeThumbnail = (input: {
  readonly creds: ReturnType<typeof GcpCredentials.fromAccessToken>;
  readonly httpClient: HttpClient.HttpClient;
  readonly thumbnail: { readonly bytes: Uint8Array; readonly mimeType: string } | undefined;
  readonly videoId: string;
}): Effect.Effect<readonly string[]> =>
  input.thumbnail === undefined
    ? Effect.succeed([])
    : runDistilled(
        "youtube",
        input.creds,
        input.httpClient,
        setThumbnails({
          media: input.thumbnail.bytes,
          mediaContentType: input.thumbnail.mimeType,
          videoId: input.videoId,
        }),
      ).pipe(
        Effect.match({
          onFailure: ({ reason }) => [
            `Video published to YouTube, but its thumbnail could not be set: ${reason}`,
          ],
          onSuccess: () => [],
        }),
      );

const parseYouTubeStat = (raw: string | undefined): number | null => {
  if (raw === undefined) {
    return null;
  }
  const parsed = Number.parseInt(raw, 10);

  return Number.isNaN(parsed) ? null : parsed;
};

const formatYouTubeHandle = (customUrl: string | undefined, channelId: string): string => {
  const trimmed = customUrl?.trim() ?? "";
  const raw = trimmed.length > 0 ? trimmed : `@${channelId}`;

  return raw.startsWith("@") ? raw : `@${raw}`;
};

const notifyYouTubeChannelProfile = (input: {
  readonly channel:
    | {
        readonly id?: string | undefined;
        readonly snippet?:
          | {
              readonly customUrl?: string | undefined;
              readonly title?: string | undefined;
            }
          | undefined;
      }
    | undefined;
  readonly fallbackChannelId: string;
  readonly onProfileRefreshed?:
    | ((profile: { readonly displayName: string; readonly handle: string }) => void)
    | undefined;
}): void => {
  const snippet = input.channel?.snippet;
  const channelTitle = snippet?.title?.trim() ?? "";
  if (channelTitle.length === 0) {
    return;
  }

  const channelId = input.channel?.id?.trim() || input.fallbackChannelId;
  input.onProfileRefreshed?.({
    displayName: channelTitle,
    handle: formatYouTubeHandle(snippet?.customUrl, channelId),
  });
};

/**
 * YouTube adapter powered by `@distilled.cloud/gcp/youtube_v3`:
 * - Uploads Shorts (`#Shorts` metadata) & standard videos (`insertVideos` via `youtube.upload`)
 * - Posts an optional human-approved first comment (`insertCommentThreads` via `youtube.force-ssl`)
 * - Verifies live public status (`listVideos` via `youtube.readonly`)
 * - Fetches Day-1 video statistics (`views`, `likes`, `comments` via `youtube.readonly` — zero unverified Analytics claims)
 */
export const makeYouTubeAdapter = (httpClient: HttpClient.HttpClient): SocialPlatformAdapter => ({
  fetchNativePosts: Effect.fn(function* (credentials, limit = 20, options) {
    const credentialsLayer = GcpCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const channels = yield* runDistilled(
      "youtube",
      credentialsLayer,
      httpClient,
      listChannels({
        ...(credentials.externalAccountId.startsWith("UC")
          ? { id: [credentials.externalAccountId] }
          : { mine: true }),
        part: ["snippet", "contentDetails"],
      }),
    );

    const channel = channels.items?.[0];
    notifyYouTubeChannelProfile({
      channel,
      fallbackChannelId: credentials.externalAccountId,
      onProfileRefreshed: options?.onProfileRefreshed,
    });

    const uploadsPlaylistId = channel?.contentDetails?.relatedPlaylists?.uploads;

    if (uploadsPlaylistId === undefined || uploadsPlaylistId.length === 0) {
      return [];
    }

    const playlistItems = yield* runDistilled(
      "youtube",
      credentialsLayer,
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

    if (Array.isReadonlyArrayEmpty(videoIds)) {
      return [];
    }

    const response = yield* runDistilled(
      "youtube",
      credentialsLayer,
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

      return [
        {
          clicks: null,
          comments: parseYouTubeStat(video.statistics?.commentCount),
          externalPostId: id,
          impressions: null,
          likes: parseYouTubeStat(video.statistics?.likeCount),
          permalink: `https://www.youtube.com/watch?v=${id}`,
          platform: "youtube" as const,
          publishedAtIso: video.snippet?.publishedAt ?? fallbackPublishedAtIso,
          reach: null,
          saves: null,
          shares: null,
          source: "native" as const,
          views: parseYouTubeStat(video.statistics?.viewCount),
        },
      ];
    });
  }),

  platform: "youtube",

  publish: Effect.fn(function* (input) {
    yield* requireValidOptions(input);
    const firstVideo = input.media.find((item) => item.mimeType.startsWith("video/"));
    if (firstVideo === undefined) {
      return yield* new SocialAdapterError({
        kind: "media_rejected",
        platform: "youtube",
        reason: "YouTube requires an MP4 or MOV video asset",
      });
    }

    const credentials = GcpCredentials.fromAccessToken({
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

    const fields = youTubeVideoFields(input.targetOptions);
    const thumbnail = yield* loadThumbnail(httpClient, input);
    const videoBytes = yield* fetchMediaBytes(
      httpClient,
      "youtube",
      firstVideo.url,
      input.workspaceId !== undefined ? { expectedWorkspaceId: input.workspaceId } : undefined,
    );

    const inserted = yield* runDistilled(
      "youtube",
      credentials,
      httpClient,
      insertVideos({
        media: videoBytes,
        mediaContentType: firstVideo.mimeType,
        ...fields.query,
        part: [
          "snippet",
          "status",
          ...(fields.recordingDate !== undefined ? ["recordingDetails"] : []),
        ],
        ...(fields.recordingDate !== undefined
          ? { recordingDetails: { recordingDate: fields.recordingDate } }
          : {}),
        snippet: {
          ...fields.snippet,
          description,
          ...(tags.length > 0 ? { tags: [...tags] } : {}),
          title,
        },
        status: {
          ...fields.status,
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

    const thumbnailWarnings = yield* setYouTubeThumbnail({
      creds: credentials,
      httpClient,
      thumbnail,
      videoId,
    });
    const { firstCommentId, warnings } = yield* publishYouTubeFirstComment({
      creds: credentials,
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
      warnings: [...thumbnailWarnings, ...warnings],
    };
  }),

  verifyLive: Effect.fn(function* (credentials, externalPostId, options) {
    const credentialsLayer = GcpCredentials.fromAccessToken({
      accessToken: credentials.accessToken,
    });

    const listed = yield* runDistilled(
      "youtube",
      credentialsLayer,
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
            reason:
              privacy === undefined
                ? "YouTube doesn't show this video"
                : `This video is ${privacy} on YouTube, but you set the post to ${expectedPrivacy}`,
          }),
      verified,
    };
  }),
});
