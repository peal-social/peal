import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { maxCount } from "peal-domain-analytics/Metrics";
import type { Range } from "peal-domain-analytics/Range";
import { instantOf } from "peal-domain-shared/CalendarDay";
import type { LiveReadError } from "../../Analytics/LiveInsights.ts";
import type { ReadCall } from "../../Analytics/MetricsAdapters.ts";
import { bodyAs } from "../Exchange.ts";
import { type PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { codeOf, isOk, postJson, scopeRefusalCodes, type TikTokSettings } from "./TikTokApi.ts";
import { statsScope, videoListScope } from "./TikTokMetrics.ts";

// Live TikTok account insights & follower demographics reader over `TikTokApi`.
// - Account insights: uses Display API `/v2/user/info/` (`user.info.stats`) and
//   optional `/v2/video/list/` (`video.list`) range rollup.
// - Follower demographics: TikTok exposes audience gender/country/age breakdowns
//   only via the TikTok Business Account API (`business.account.insights` /
//   Business Account token); accounts without that scope cleanly answer
//   `LiveAuthOrScope` (HTTP 409).
//
// SDK gap: no `@distilled.cloud/tiktok` package exists for TikTok Display API v2
// (`/v2/...`) or Business Account API (`/v2/business/get/`); kept consumer-side
// over `PlatformHttp` until verified against real wire responses.

const businessInsightsScope = "business.account.insights";

const UserInfoResponse = Schema.Struct({
  data: Schema.optional(
    Schema.Struct({
      user: Schema.optional(
        Schema.Struct({
          follower_count: Schema.optional(Schema.Number),
          following_count: Schema.optional(Schema.Number),
          likes_count: Schema.optional(Schema.Number),
          video_count: Schema.optional(Schema.Number),
        }),
      ),
    }),
  ),
});

const VideoListResponse = Schema.Struct({
  data: Schema.optional(
    Schema.Struct({
      videos: Schema.Struct({
        id: Schema.String,
        create_time: Schema.optional(Schema.Number),
        like_count: Schema.optional(Schema.Number),
        comment_count: Schema.optional(Schema.Number),
        share_count: Schema.optional(Schema.Number),
        view_count: Schema.optional(Schema.Number),
      }).pipe(Schema.Array, Schema.optional),
    }),
  ),
});

const BusinessDemographicsResponse = Schema.Struct({
  data: Schema.optional(
    Schema.Struct({
      audience_genders: Schema.Struct({
        gender: Schema.String,
        percentage: Schema.Number,
      }).pipe(Schema.Array, Schema.optional),
      audience_countries: Schema.Struct({
        country: Schema.String,
        percentage: Schema.Number,
      }).pipe(Schema.Array, Schema.optional),
      audience_ages: Schema.Struct({
        age: Schema.String,
        percentage: Schema.Number,
      }).pipe(Schema.Array, Schema.optional),
    }),
  ),
});

const countOf = (value: number | undefined): number | null =>
  value === undefined || !Number.isFinite(value) || value < 0
    ? null
    : Math.min(Math.round(value), maxCount);

const pctOf = (value: number): number => Math.round(value * 10_000) / 10_000;

const mapTikTokError = (answer: PlatformAnswer): LiveReadError => {
  if (answer.status >= 500) return { _tag: "LiveUnavailable" };
  if (answer.status === 429) return { _tag: "LiveRateLimited" };
  const code = codeOf(answer);
  if (Option.contains(code, "access_token_invalid")) return TokenRefused.make();
  if (
    answer.status === 401 ||
    answer.status === 403 ||
    Option.exists(code, (named) => scopeRefusalCodes.has(named))
  ) {
    return { _tag: "LiveAuthOrScope" };
  }
  return { _tag: "LiveUnavailable" };
};

export interface TikTokAccountInsightsData {
  readonly followers: number | null;
  readonly following: number | null;
  readonly totalLikes: number | null;
  readonly videoCount: number | null;
  readonly rangeSummary: {
    readonly videosInRange: number | null;
    readonly views: number | null;
    readonly likes: number | null;
    readonly comments: number | null;
    readonly shares: number | null;
  };
}

export interface TikTokDemographicsData {
  readonly genders: ReadonlyArray<{ readonly gender: string; readonly percentage: number }>;
  readonly countries: ReadonlyArray<{ readonly code: string; readonly percentage: number }>;
  readonly ages: ReadonlyArray<{ readonly age: string; readonly percentage: number }>;
}

export interface TikTokDeepInsightsReader {
  readonly accountInsights: (
    call: ReadCall,
    range: Range,
  ) => Effect.Effect<TikTokAccountInsightsData, LiveReadError>;
  readonly demographics: (call: ReadCall) => Effect.Effect<TikTokDemographicsData, LiveReadError>;
}

export const tiktokDeepInsights = (
  settings: TikTokSettings,
): Effect.Effect<TikTokDeepInsightsReader, never, PlatformHttp> =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;

    const getTikTok = (
      accessToken: string,
      path: string,
      query: Readonly<Record<string, string>>,
    ) => {
      const url = new URL(path, settings.api);
      url.search = new URLSearchParams(query).toString();
      return http
        .send({
          url,
          method: "GET",
          headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
          body: null,
        })
        .pipe(Effect.mapError((): LiveReadError => ({ _tag: "LiveUnavailable" })));
    };

    return {
      accountInsights: ({ secret, scopes }, range) =>
        Effect.gen(function* () {
          if (!scopes.includes(statsScope)) {
            return yield* Effect.fail<LiveReadError>({ _tag: "LiveAuthOrScope" });
          }
          const userAnswer = yield* getTikTok(secret.accessToken, "/v2/user/info/", {
            fields: "follower_count,following_count,likes_count,video_count",
          });
          if (!isOk(userAnswer)) return yield* Effect.fail(mapTikTokError(userAnswer));
          const user = Option.flatMap(bodyAs(UserInfoResponse)(userAnswer), ({ data }) =>
            Option.fromUndefinedOr(data?.user),
          );
          if (Option.isNone(user)) {
            return yield* Effect.fail<LiveReadError>({ _tag: "LiveUnavailable" });
          }

          let rangeSummary: TikTokAccountInsightsData["rangeSummary"] = {
            videosInRange: null,
            views: null,
            likes: null,
            comments: null,
            shares: null,
          };

          if (scopes.includes(videoListScope)) {
            const listAnswer = yield* postJson(
              http,
              settings,
              secret,
              "/v2/video/list/",
              { max_count: 20 },
              {
                query: { fields: "id,create_time,like_count,comment_count,share_count,view_count" },
              },
            ).pipe(Effect.orElseSucceed(() => null));

            if (listAnswer !== null && isOk(listAnswer)) {
              const parsed = bodyAs(VideoListResponse)(listAnswer);
              if (Option.isSome(parsed)) {
                const fromSec = Math.floor(DateTime.toEpochMillis(instantOf(range.from)) / 1000);
                const toSec = Math.floor(
                  (DateTime.toEpochMillis(instantOf(range.to)) + 86_400_000) / 1000,
                );
                const inRange = (parsed.value.data?.videos ?? []).filter(
                  (v) =>
                    v.create_time !== undefined &&
                    v.create_time >= fromSec &&
                    v.create_time < toSec,
                );
                const sumOrNull = (values: ReadonlyArray<number | null>) =>
                  values.some((v) => v !== null)
                    ? values.reduce<number>((sum, v) => sum + (v ?? 0), 0)
                    : null;
                rangeSummary = {
                  videosInRange: inRange.length,
                  views: sumOrNull(inRange.map((v) => countOf(v.view_count))),
                  likes: sumOrNull(inRange.map((v) => countOf(v.like_count))),
                  comments: sumOrNull(inRange.map((v) => countOf(v.comment_count))),
                  shares: sumOrNull(inRange.map((v) => countOf(v.share_count))),
                };
              }
            }
          }

          return {
            followers: countOf(user.value.follower_count),
            following: countOf(user.value.following_count),
            totalLikes: countOf(user.value.likes_count),
            videoCount: countOf(user.value.video_count),
            rangeSummary,
          };
        }),

      demographics: ({ secret, scopes }) =>
        Effect.gen(function* () {
          if (!scopes.includes(businessInsightsScope)) {
            return yield* Effect.fail<LiveReadError>({ _tag: "LiveAuthOrScope" });
          }
          const businessId = secret.account?.id ?? "";
          const answer = yield* getTikTok(secret.accessToken, "/v2/business/get/", {
            business_id: businessId,
            fields: JSON.stringify(["audience_genders", "audience_countries", "audience_ages"]),
          });
          if (!isOk(answer)) return yield* Effect.fail(mapTikTokError(answer));
          const parsed = bodyAs(BusinessDemographicsResponse)(answer);
          if (Option.isNone(parsed)) {
            return yield* Effect.fail<LiveReadError>({ _tag: "LiveUnavailable" });
          }
          const data = parsed.value.data;
          return {
            genders: (data?.audience_genders ?? [])
              .map((g) => ({ gender: g.gender, percentage: pctOf(g.percentage) }))
              .toSorted((a, b) => b.percentage - a.percentage),
            countries: (data?.audience_countries ?? [])
              .map((c) => ({ code: c.country, percentage: pctOf(c.percentage) }))
              .toSorted((a, b) => b.percentage - a.percentage),
            ages: (data?.audience_ages ?? [])
              .map((a) => ({ age: a.age, percentage: pctOf(a.percentage) }))
              .toSorted((a, b) => b.percentage - a.percentage),
          };
        }),
    };
  });
