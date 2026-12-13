import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Count } from "peal-domain-analytics/Metrics";
import { PutOff, Unreadable } from "peal-domain-analytics/Reader.external";
import type { ExternalPlatformPost, MetricsAdapter } from "../../Analytics/MetricsAdapters.ts";
import { bodyAs } from "../Exchange.ts";
import { type PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import {
  codeOf,
  isOk,
  postJson,
  scopeRefusalCodes,
  tiktokAnswer,
  type TikTokSettings,
} from "./TikTokApi.ts";
import { tiktokSettings } from "./TikTokSettings.ts";

// TikTok's counts, from the old server's `tiktok-metrics.ts` and
// `token-accounts.ts`: a video's likes, comments, shares and views with the
// Display API (`video.list`), and the creator's counters with the user
// info endpoint (`user.info.stats`, which TikTok grants after a review).

/** The scope that lets Peal read the creator's videos. */
export const videoListScope = "video.list";

/** The scope the creator's counters need. */
export const statsScope = "user.info.stats";

// A public post's id, as TikTok gives it: digits. A post only its creator
// sees is known by its publish_id, which nothing reads back.
const videoId = /^\d+$/u;

const Videos = tiktokAnswer(
  Schema.Struct({
    videos: Schema.Struct({
      id: Schema.String,
      create_time: Schema.optionalKey(Schema.Finite),
      share_url: Schema.optionalKey(Schema.String),
      like_count: Schema.optionalKey(Count),
      comment_count: Schema.optionalKey(Count),
      share_count: Schema.optionalKey(Count),
      view_count: Schema.optionalKey(Count),
    }).pipe(Schema.Array, Schema.optionalKey),
  }),
);

const UserStats = tiktokAnswer(
  Schema.Struct({
    user: Schema.Struct({
      follower_count: Schema.optionalKey(Count),
      following_count: Schema.optionalKey(Count),
      video_count: Schema.optionalKey(Count),
    }),
  }),
);

/**
 * What a refused read means: the token's (TikTok's own error naming it,
 * which the gate renews); a scope the creator did not grant, read nothing
 * until they reconnect (`paused`, never marking the account); anything
 * else put off.
 */
const refusedRead = (answer: PlatformAnswer) => {
  const code = codeOf(answer);
  if (Option.exists(code, (named) => scopeRefusalCodes.has(named)))
    return Unreadable.make({ reason: "paused" });
  if (Option.contains(code, "access_token_invalid")) return TokenRefused.make();
  return PutOff.make();
};

export const tiktokMetrics = (settings: TikTokSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;

    const reader: MetricsAdapter = {
      post: ({ secret, scopes, platformPostId }) =>
        Effect.gen(function* () {
          if (!scopes.includes(videoListScope)) return yield* Unreadable.make({ reason: "paused" });
          // Only a public post has an id TikTok shows.
          if (!videoId.test(platformPostId)) return { _tag: "Missing" } as const;
          const answer = yield* postJson(
            http,
            settings,
            secret,
            "/v2/video/query/",
            { filters: { video_ids: [platformPostId] } },
            { query: { fields: "id,like_count,comment_count,share_count,view_count" } },
          ).pipe(Effect.mapError(() => PutOff.make()));
          if (!isOk(answer)) return yield* refusedRead(answer);

          const read = bodyAs(Videos)(answer);
          if (Option.isNone(read)) return { _tag: "Failed" } as const;
          const video = (read.value.data?.videos ?? []).find((each) => each.id === platformPostId);
          if (video === undefined) return { _tag: "Missing" } as const;
          return {
            _tag: "Counted",
            metrics: {
              likes: video.like_count ?? 0,
              comments: video.comment_count ?? 0,
              shares: video.share_count ?? 0,
              quotes: null,
              impressions: video.view_count ?? null,
              clicks: null,
              reach: null,
              saves: null,
              views: video.view_count ?? null,
            },
          } as const;
        }),
      socialAccount: ({ secret, scopes }) =>
        Effect.gen(function* () {
          if (!scopes.includes(statsScope)) return yield* Unreadable.make({ reason: "paused" });
          const url = new URL("/v2/user/info/", settings.api);
          url.search = new URLSearchParams({
            fields: "follower_count,following_count,video_count",
          }).toString();
          const answer = yield* http
            .send({
              url,
              method: "GET",
              headers: {
                accept: "application/json",
                authorization: `Bearer ${secret.accessToken}`,
              },
              body: null,
            })
            .pipe(Effect.mapError(() => PutOff.make()));
          if (!isOk(answer)) return yield* refusedRead(answer);
          const user = Option.flatMap(bodyAs(UserStats)(answer), ({ data }) =>
            Option.fromUndefinedOr(data?.user),
          );
          if (Option.isNone(user)) return yield* PutOff.make();

          return {
            counters: {
              followers: user.value.follower_count ?? null,
              following: user.value.following_count ?? null,
              posts: user.value.video_count ?? null,
            },
            days: [],
          };
        }),
      listPosts: ({ secret, scopes, limit }) =>
        Effect.gen(function* () {
          if (!scopes.includes(videoListScope)) return yield* Unreadable.make({ reason: "paused" });
          const answer = yield* postJson(
            http,
            settings,
            secret,
            "/v2/video/list/",
            { max_count: Math.min(limit, 20) },
            {
              query: {
                fields: "id,create_time,share_url,like_count,comment_count,share_count,view_count",
              },
            },
          ).pipe(Effect.mapError(() => PutOff.make()));
          if (!isOk(answer)) return yield* refusedRead(answer);
          const read = bodyAs(Videos)(answer);
          if (Option.isNone(read)) return yield* PutOff.make();

          return (read.value.data?.videos ?? []).flatMap(
            (video): ReadonlyArray<ExternalPlatformPost> => {
              if (!videoId.test(video.id) || video.create_time === undefined) return [];
              const views = video.view_count ?? null;
              return [
                {
                  platformPostId: video.id,
                  permalink: video.share_url ?? null,
                  publishedAt: DateTime.makeUnsafe(video.create_time * 1000),
                  metrics: {
                    likes: video.like_count ?? 0,
                    comments: video.comment_count ?? 0,
                    shares: video.share_count ?? 0,
                    quotes: null,
                    impressions: views,
                    clicks: null,
                    reach: null,
                    saves: null,
                    views,
                  },
                },
              ];
            },
          );
        }),
    };
    return reader;
  });

/** TikTok's entry in the real metrics registry: none where TikTok's app is not set. */
export const tiktokMetricsEntry = tiktokSettings.pipe(
  Effect.flatMap((settings) =>
    settings === null
      ? Effect.succeed({})
      : Effect.map(tiktokMetrics(settings), (tiktok) => ({ tiktok })),
  ),
  Effect.orDie,
);
