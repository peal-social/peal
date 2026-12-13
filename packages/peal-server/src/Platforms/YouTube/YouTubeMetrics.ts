import { listChannels, listPlaylistItems, listVideos } from "@distilled.cloud/gcp/youtube_v3";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { maxCount } from "peal-domain-analytics/Metrics";
import { PutOff } from "peal-domain-analytics/Reader.external";
import type { ExternalPlatformPost, MetricsAdapter } from "../../Analytics/MetricsAdapters.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { type Failed, google } from "../Google/Gcp.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";

// A YouTube channel's numbers, from the old server's readers
// (`analytics/infrastructure/platforms/youtube/` and `accounts/token-accounts.ts`
// on main), through the SDK, with the channel's token (`youtube.readonly`),
// so private and unlisted videos are read too; one quota unit a call.
//
// - A video (`videos.list`, `part=statistics`): views count as
//   impressions, comments as comments; YouTube has no shares nor quotes. A
//   video the answer leaves out is missing: deleted, or no longer the
//   channel's.
// - The channel (`channels.list`, `part=statistics`): its subscribers,
//   which YouTube rounds and the owner may hide (`hiddenSubscriberCount`),
//   and its public videos. Its total views pass what a count holds and are
//   not kept.
//
// Only a 401 in Google's own error refuses the token; the quota (403) or a
// 429 puts the read off; anything else fails this post alone.

/** A count the API writes as a string; none when hidden, or past what a count holds. */
const countOf = (written: string | undefined): number | null =>
  written !== undefined && /^\d{1,10}$/u.test(written) && Number(written) <= maxCount
    ? Number(written)
    : null;

const tokenRefused = (failed: Failed) =>
  failed._tag === "Answered" && failed.status === 401 && failed.own;

export const youtubeMetrics = Effect.gen(function* () {
  const http = yield* PlatformHttp;
  const sdk =
    (secret: Secret) =>
    <A, E extends { readonly _tag: string }, R>(call: Effect.Effect<A, E, R>) =>
      call.pipe(google(secret.accessToken), Effect.provideService(PlatformHttp, http));

  const adapter: MetricsAdapter = {
    post: ({ secret, platformPostId }) =>
      listVideos({ id: [platformPostId], part: ["statistics"] }).pipe(
        sdk(secret),
        Effect.map((answer) => {
          const video = answer.items.find((item) => item.id === platformPostId);
          if (video === undefined) return { _tag: "Missing" } as const;
          const statistics = video.statistics;
          const views = countOf(statistics?.viewCount);
          return {
            _tag: "Counted",
            metrics: {
              likes: countOf(statistics?.likeCount) ?? 0,
              comments: countOf(statistics?.commentCount) ?? 0,
              shares: 0,
              quotes: null,
              impressions: views,
              clicks: null,
              reach: null,
              saves: null,
              views,
            },
          } as const;
        }),
        Effect.catch(
          (failed: Failed): Effect.Effect<{ readonly _tag: "Failed" }, PutOff | TokenRefused> => {
            if (tokenRefused(failed)) return Effect.fail(TokenRefused.make());
            if (
              failed._tag === "NoAnswer" ||
              (failed._tag === "Answered" &&
                (failed.status === 403 || failed.status === 429 || failed.status >= 500))
            ) {
              return Effect.fail(PutOff.make());
            }
            return Effect.succeed({ _tag: "Failed" } as const);
          },
        ),
      ),
    socialAccount: ({ secret }) =>
      listChannels({ id: [secret.account?.id ?? ""], part: ["statistics"] }).pipe(
        sdk(secret),
        Effect.map((answer) => {
          const statistics = answer.items?.[0]?.statistics;
          return {
            counters: {
              followers:
                statistics?.hiddenSubscriberCount === true
                  ? null
                  : countOf(statistics?.subscriberCount),
              following: null,
              posts: countOf(statistics?.videoCount),
            },
            days: [],
          };
        }),
        Effect.catch((failed: Failed): Effect.Effect<never, PutOff | TokenRefused> =>
          tokenRefused(failed) ? Effect.fail(TokenRefused.make()) : Effect.fail(PutOff.make()),
        ),
      ),
    listPosts: ({ secret, limit }) =>
      Effect.gen(function* () {
        const channels = yield* listChannels({
          id: [secret.account?.id ?? ""],
          part: ["contentDetails"],
        }).pipe(sdk(secret));
        const uploads = channels.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
        if (uploads === undefined || uploads === "") return [];
        const playlist = yield* listPlaylistItems({
          playlistId: uploads,
          part: ["contentDetails", "snippet"],
          maxResults: Math.min(limit, 50),
        }).pipe(sdk(secret));
        const items = (playlist.items ?? []).flatMap((item) => {
          const id = item.contentDetails?.videoId ?? item.snippet?.resourceId?.videoId;
          const published = item.contentDetails?.videoPublishedAt ?? item.snippet?.publishedAt;
          if (id === undefined || published === undefined) return [];
          const millis = Date.parse(published);
          return Number.isNaN(millis) ? [] : [{ id, publishedAt: DateTime.makeUnsafe(millis) }];
        });
        if (items.length === 0) return [];
        const stats = yield* listVideos({
          id: items.map((item) => item.id),
          part: ["statistics"],
        }).pipe(sdk(secret));

        const byId = new Map((stats.items ?? []).map((video) => [video.id, video.statistics]));
        return items.map((item): ExternalPlatformPost => {
          const statistics = byId.get(item.id);
          const views = countOf(statistics?.viewCount);
          return {
            platformPostId: item.id,
            permalink: `https://www.youtube.com/watch?v=${encodeURIComponent(item.id)}`,
            publishedAt: item.publishedAt,
            metrics:
              statistics === undefined
                ? null
                : {
                    likes: countOf(statistics.likeCount) ?? 0,
                    comments: countOf(statistics.commentCount) ?? 0,
                    shares: 0,
                    quotes: null,
                    impressions: views,
                    clicks: null,
                    reach: null,
                    saves: null,
                    views,
                  },
          };
        });
      }).pipe(
        Effect.catch((failed: Failed): Effect.Effect<never, PutOff | TokenRefused> =>
          tokenRefused(failed) ? Effect.fail(TokenRefused.make()) : Effect.fail(PutOff.make()),
        ),
      ),
  };
  return adapter;
});
