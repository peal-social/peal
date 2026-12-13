import {
  getIGUser,
  getPage,
  listIGUserForIGOnlyAPIInsights,
  listIGUserInsights,
  listPageInsights,
  listPagePostInsights,
} from "@distilled.cloud/meta-business/meta-business";
import type { MetaBusinessOpContext } from "@distilled.cloud/meta-business/Protocol";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { maxCount } from "peal-domain-analytics/Metrics";
import type { Range } from "peal-domain-analytics/Range";
import { CalendarDay, instantOf as dayInstantOf } from "peal-domain-shared/CalendarDay";
import type { LiveReadError } from "../../Analytics/LiveInsights.ts";
import type { ReadCall } from "../../Analytics/MetricsAdapters.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import {
  type As,
  decoded,
  type Failed,
  graph,
  instantOf,
  type MetaApp,
  type MetaHosts,
  refusalOf,
} from "./Graph.ts";

// Live deep-insight & demographic readers for Instagram and Facebook Pages,
// built over `@distilled.cloud/meta-business` and `Meta/Graph.ts`.
// Every function preserves `null` vs `0` semantics: metrics Meta omits stay null.

const BreakdownResult = Schema.Struct({
  dimension_values: Schema.String.pipe(Schema.Array, Schema.optional),
  value: Schema.optional(Schema.Json),
});

const Breakdown = Schema.Struct({
  dimension_keys: Schema.String.pipe(Schema.Array, Schema.optional),
  results: BreakdownResult.pipe(Schema.Array, Schema.optional),
});

const DeepInsights = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      values: Schema.Struct({
        value: Schema.optional(Schema.Json),
        end_time: Schema.optional(Schema.String),
      }).pipe(Schema.Array, Schema.optional),
      total_value: Schema.optional(
        Schema.Struct({
          value: Schema.optional(Schema.Json),
          breakdowns: Breakdown.pipe(Schema.Array, Schema.optional),
        }),
      ),
    }),
  ),
});
type DeepInsights = typeof DeepInsights.Type;

const InstagramUser = Schema.Struct({
  followers_count: Schema.optional(Schema.Finite),
  follows_count: Schema.optional(Schema.Finite),
  media_count: Schema.optional(Schema.Finite),
});

const FacebookPage = Schema.Struct({
  followers_count: Schema.optional(Schema.Finite),
  fan_count: Schema.optional(Schema.Finite),
});

const countOf = (value: Schema.Json | undefined): number | null =>
  Predicate.isNumber(value) && Number.isFinite(value) && value >= 0
    ? Math.min(Math.round(value), maxCount)
    : null;

const sumGiven = (values: ReadonlyArray<number | null>): number | null =>
  values.some((each) => each !== null)
    ? values.reduce<number>((sum, each) => sum + (each ?? 0), 0)
    : null;

const recordOf = (value: Schema.Json | undefined) => {
  const result: Record<string, number> = {};
  if (!Predicate.isReadonlyObject(value)) return result;
  for (const [key, raw] of Object.entries(value)) {
    if (!Predicate.isNumber(raw)) continue;
    const parsed = countOf(raw);
    if (parsed !== null) result[key] = parsed;
  }
  return result;
};

const totalOf = (insights: DeepInsights | null, name: string): number | null => {
  const found = insights?.data.find((each) => each.name === name);
  if (found === undefined) return null;
  const direct = countOf(found.total_value?.value);
  if (direct !== null) return direct;
  if (found.values === undefined || found.values.length === 0) return null;
  return sumGiven(found.values.map((entry) => countOf(entry.value)));
};

const mapFailure = (failed: Failed): LiveReadError => {
  if (failed._tag !== "Answered") return { _tag: "LiveUnavailable" };
  const refusal = refusalOf(failed);
  if (refusal._tag === "token") {
    return refusal.permission ? { _tag: "LiveAuthOrScope" } : TokenRefused.make();
  }
  if (refusal._tag === "gone") return { _tag: "LiveNotFound" };
  if (refusal._tag === "rateLimited") return { _tag: "LiveRateLimited" };
  return { _tag: "LiveUnavailable" };
};

const rangeBounds = (range: Range) => {
  const sinceMs = DateTime.toEpochMillis(dayInstantOf(range.from));
  const untilMs = DateTime.toEpochMillis(dayInstantOf(range.to)) + 86_400_000;
  return {
    since: String(Math.floor(sinceMs / 1000)),
    until: String(Math.floor(untilMs / 1000)),
  };
};

const dayKeyOf = (endTime: string | undefined): CalendarDay | null => {
  const at = instantOf(endTime);
  if (at === null) return null;
  // Meta dates daily insight buckets by their end_time (next midnight): subtract one day.
  return CalendarDay.make(
    DateTime.formatIso(DateTime.makeUnsafe(at.getTime() - 86_400_000)).slice(0, 10),
  );
};

export interface AgeGenderBucket {
  readonly age: string;
  readonly gender: string;
  readonly count: number;
}

export interface NamedCount {
  readonly name: string;
  readonly count: number;
}

export interface CountryCount {
  readonly code: string;
  readonly count: number;
}

export interface InstagramAccountInsightsData {
  readonly followers: number | null;
  readonly following: number | null;
  readonly mediaCount: number | null;
  readonly summary: {
    readonly reach: number | null;
    readonly views: number | null;
    readonly accountsEngaged: number | null;
    readonly totalInteractions: number | null;
    readonly profileViews: number | null;
    readonly websiteClicks: number | null;
    readonly likes: number | null;
    readonly comments: number | null;
    readonly shares: number | null;
    readonly saves: number | null;
  };
  readonly daily: ReadonlyArray<{
    readonly date: CalendarDay;
    readonly reach: number | null;
    readonly followerCount: number | null;
  }>;
}

export interface AudienceDemographicsData {
  readonly ageGender: ReadonlyArray<AgeGenderBucket>;
  readonly cities: ReadonlyArray<NamedCount>;
  readonly countries: ReadonlyArray<CountryCount>;
}

export interface InstagramFollowerHistoryData {
  readonly currentFollowers: number | null;
  readonly days: ReadonlyArray<{
    readonly date: CalendarDay;
    readonly newFollowers: number | null;
  }>;
}

export interface InstagramOnlineFollowersData {
  readonly date: CalendarDay | null;
  readonly hours: ReadonlyArray<{ readonly hour: number; readonly followers: number }>;
}

export interface FacebookPageInsightsData {
  readonly followers: number | null;
  readonly fans: number | null;
  readonly summary: {
    readonly impressions: number | null;
    readonly reach: number | null;
    readonly postEngagements: number | null;
    readonly pageViews: number | null;
    readonly fanAdds: number | null;
    readonly fanRemoves: number | null;
    readonly videoViews: number | null;
  };
  readonly daily: ReadonlyArray<{
    readonly date: CalendarDay;
    readonly impressions: number | null;
    readonly reach: number | null;
    readonly postEngagements: number | null;
    readonly pageViews: number | null;
    readonly fans: number | null;
    readonly fanAdds: number | null;
    readonly fanRemoves: number | null;
    readonly videoViews: number | null;
  }>;
}

export interface FacebookPostReactionsData {
  readonly total: number | null;
  readonly reactions: {
    readonly like: number | null;
    readonly love: number | null;
    readonly wow: number | null;
    readonly haha: number | null;
    readonly sad: number | null;
    readonly angry: number | null;
  };
}

export interface MetaDeepInsightsReader {
  readonly instagramAccountInsights: (
    call: ReadCall,
    range: Range,
  ) => Effect.Effect<InstagramAccountInsightsData, LiveReadError>;
  readonly instagramDemographics: (
    call: ReadCall,
    options: {
      readonly metric: "follower_demographics" | "engaged_audience_demographics";
      readonly timeframe: "this_month" | "last_30_days" | "last_90_days";
    },
  ) => Effect.Effect<AudienceDemographicsData, LiveReadError>;
  readonly instagramFollowerHistory: (
    call: ReadCall,
    range: Range,
  ) => Effect.Effect<InstagramFollowerHistoryData, LiveReadError>;
  readonly instagramOnlineFollowers: (
    call: ReadCall,
  ) => Effect.Effect<InstagramOnlineFollowersData, LiveReadError>;
  readonly facebookPageInsights: (
    call: ReadCall,
    range: Range,
  ) => Effect.Effect<FacebookPageInsightsData, LiveReadError>;
  readonly facebookPageDemographics: (
    call: ReadCall,
  ) => Effect.Effect<AudienceDemographicsData, LiveReadError>;
  readonly facebookPostReactions: (
    call: ReadCall,
    platformPostId: string,
  ) => Effect.Effect<FacebookPostReactionsData, LiveReadError>;
}

export const metaDeepInsights = (settings: {
  readonly meta: MetaApp | null;
  readonly hosts: MetaHosts;
}): Effect.Effect<MetaDeepInsightsReader, never, PlatformHttp> =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const { hosts } = settings;

    const onGraph = <A, E extends { readonly _tag: string }>(
      as: As,
      effect: Effect.Effect<A, E, MetaBusinessOpContext>,
    ) => graph(as)(effect).pipe(Effect.provideService(PlatformHttp, http));

    const optional = <A>(effect: Effect.Effect<A, Failed>) =>
      effect.pipe(
        Effect.map((value): A | null => value),
        Effect.catch((failed): Effect.Effect<A | null, LiveReadError> => {
          const mapped = mapFailure(failed);
          return mapped._tag === "TokenRefused" || mapped._tag === "LiveRateLimited"
            ? Effect.fail(mapped)
            : Effect.succeed(null);
        }),
      );

    const facebookAs = (secret: Secret): As => ({
      token: secret.accessToken,
      origin: hosts.facebookGraph,
      proofOf: settings.meta,
    });

    const instagramAs = (secret: Secret): As =>
      secret.account?.server === "instagramLogin"
        ? { token: secret.accessToken, origin: hosts.instagramGraph, proofOf: null }
        : { token: secret.accessToken, origin: hosts.facebookGraph, proofOf: settings.meta };

    const igInsightsCall = (
      call: ReadCall,
      params: {
        readonly metric: Array<string>;
        readonly period: string;
        readonly metric_type?: string;
        readonly breakdown?: Array<string>;
        readonly timeframe?: string;
        readonly since?: string;
        readonly until?: string;
      },
    ): Effect.Effect<DeepInsights, Failed> => {
      const as = instagramAs(call.secret);
      const accountId = call.secret.account?.id ?? "me";
      const read: Effect.Effect<unknown, Failed> =
        call.secret.account?.server === "instagramLogin"
          ? onGraph(
              as,
              listIGUserForIGOnlyAPIInsights({
                ig_user_for_ig_only_api_id: accountId,
                ...params,
              }),
            )
          : onGraph(as, listIGUserInsights({ ig_user_id: accountId, ...params }));
      return read.pipe(Effect.flatMap(decoded(DeepInsights)));
    };

    const parseGenderAgeMap = (map: Readonly<Record<string, number>>): Array<AgeGenderBucket> =>
      Object.entries(map)
        .map(([key, count]) => {
          const dot = key.indexOf(".");
          const gender = dot > 0 ? key.slice(0, dot) : "U";
          const age = dot > 0 ? key.slice(dot + 1) : key;
          return { age, gender, count };
        })
        .sort((a, b) => b.count - a.count || a.age.localeCompare(b.age));

    const parseBreakdown = (
      insights: DeepInsights | null,
      metricName: string,
    ): ReadonlyArray<typeof BreakdownResult.Type> => {
      const entry = insights?.data.find((each) => each.name === metricName);
      return entry?.total_value?.breakdowns?.flatMap((b) => b.results ?? []) ?? [];
    };

    return {
      instagramAccountInsights: (call, range) =>
        Effect.gen(function* () {
          const as = instagramAs(call.secret);
          const accountId = call.secret.account?.id ?? "me";
          const user = yield* onGraph(
            as,
            getIGUser({
              ig_user_id: accountId,
              fields: ["followers_count", "follows_count", "media_count"],
            }),
          ).pipe(Effect.flatMap(decoded(InstagramUser)), Effect.mapError(mapFailure));

          const bounds = rangeBounds(range);
          const dailyRaw = yield* optional(
            igInsightsCall(call, {
              metric: ["reach", "follower_count"],
              period: "day",
              ...bounds,
            }),
          );
          const totalsRaw = yield* optional(
            igInsightsCall(call, {
              metric: [
                "views",
                "accounts_engaged",
                "total_interactions",
                "profile_views",
                "website_clicks",
                "likes",
                "comments",
                "shares",
                "saves",
              ],
              period: "day",
              metric_type: "total_value",
              ...bounds,
            }),
          );

          const byDay = new Map<string, { reach: number | null; followerCount: number | null }>();
          for (const metric of dailyRaw?.data ?? []) {
            if (metric.name !== "reach" && metric.name !== "follower_count") continue;
            for (const entry of metric.values ?? []) {
              const day = dayKeyOf(entry.end_time);
              if (day === null) continue;
              const row = byDay.get(day) ?? { reach: null, followerCount: null };
              if (metric.name === "reach") row.reach = countOf(entry.value);
              if (metric.name === "follower_count") row.followerCount = countOf(entry.value);
              byDay.set(day, row);
            }
          }
          const daily = [...byDay.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, counts]) => ({ date: CalendarDay.make(date), ...counts }));

          return {
            followers: countOf(user.followers_count),
            following: countOf(user.follows_count),
            mediaCount: countOf(user.media_count),
            summary: {
              reach: sumGiven(daily.map((d) => d.reach)),
              views: totalOf(totalsRaw, "views"),
              accountsEngaged: totalOf(totalsRaw, "accounts_engaged"),
              totalInteractions: totalOf(totalsRaw, "total_interactions"),
              profileViews: totalOf(totalsRaw, "profile_views"),
              websiteClicks: totalOf(totalsRaw, "website_clicks"),
              likes: totalOf(totalsRaw, "likes"),
              comments: totalOf(totalsRaw, "comments"),
              shares: totalOf(totalsRaw, "shares"),
              saves: totalOf(totalsRaw, "saves"),
            },
            daily,
          };
        }),

      instagramDemographics: (call, { metric, timeframe }) =>
        Effect.gen(function* () {
          const [ageGenderRaw, cityRaw, countryRaw] = yield* Effect.all(
            [
              optional(
                igInsightsCall(call, {
                  metric: [metric],
                  period: "lifetime",
                  metric_type: "total_value",
                  timeframe,
                  breakdown: ["age", "gender"],
                }),
              ),
              optional(
                igInsightsCall(call, {
                  metric: [metric],
                  period: "lifetime",
                  metric_type: "total_value",
                  timeframe,
                  breakdown: ["city"],
                }),
              ),
              optional(
                igInsightsCall(call, {
                  metric: [metric],
                  period: "lifetime",
                  metric_type: "total_value",
                  timeframe,
                  breakdown: ["country"],
                }),
              ),
            ],
            { concurrency: 1 },
          );

          const ageGender = parseBreakdown(ageGenderRaw, metric)
            .flatMap((entry): ReadonlyArray<AgeGenderBucket> => {
              const count = countOf(entry.value);
              const age = entry.dimension_values?.[0];
              const gender = entry.dimension_values?.[1];
              return count === null || age === undefined || gender === undefined
                ? []
                : [{ age, gender, count }];
            })
            .sort((a, b) => b.count - a.count || a.age.localeCompare(b.age));

          const cities = parseBreakdown(cityRaw, metric)
            .flatMap((entry): ReadonlyArray<NamedCount> => {
              const count = countOf(entry.value);
              const name = entry.dimension_values?.[0];
              return count === null || name === undefined ? [] : [{ name, count }];
            })
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

          const countries = parseBreakdown(countryRaw, metric)
            .flatMap((entry): ReadonlyArray<CountryCount> => {
              const count = countOf(entry.value);
              const code = entry.dimension_values?.[0];
              return count === null || code === undefined ? [] : [{ code, count }];
            })
            .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));

          return { ageGender, cities, countries };
        }),

      instagramFollowerHistory: (call, range) =>
        Effect.gen(function* () {
          const as = instagramAs(call.secret);
          const accountId = call.secret.account?.id ?? "me";
          const user = yield* onGraph(
            as,
            getIGUser({ ig_user_id: accountId, fields: ["followers_count"] }),
          ).pipe(Effect.flatMap(decoded(InstagramUser)), Effect.mapError(mapFailure));

          const raw = yield* optional(
            igInsightsCall(call, {
              metric: ["follower_count"],
              period: "day",
              ...rangeBounds(range),
            }),
          );
          const values = raw?.data.find((each) => each.name === "follower_count")?.values ?? [];
          const days = values
            .flatMap((entry) => {
              const date = dayKeyOf(entry.end_time);
              return date === null ? [] : [{ date, newFollowers: countOf(entry.value) }];
            })
            .sort((a, b) => a.date.localeCompare(b.date));

          return {
            currentFollowers: countOf(user.followers_count),
            days,
          };
        }),

      instagramOnlineFollowers: (call) =>
        Effect.gen(function* () {
          const raw = yield* igInsightsCall(call, {
            metric: ["online_followers"],
            period: "lifetime",
          }).pipe(Effect.mapError(mapFailure));
          const latest = raw.data.find((each) => each.name === "online_followers")?.values?.at(-1);
          const counts = recordOf(latest?.value);
          const hours = Object.entries(counts)
            .flatMap(([key, followers]) => {
              const hour = Number(key);
              return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? [{ hour, followers }] : [];
            })
            .sort((a, b) => a.hour - b.hour);

          return {
            date: dayKeyOf(latest?.end_time),
            hours,
          };
        }),

      facebookPageInsights: (call, range) =>
        Effect.gen(function* () {
          const as = facebookAs(call.secret);
          const pageId = call.secret.account?.id ?? "me";
          const page = yield* onGraph(
            as,
            getPage({ page_id: pageId, fields: ["followers_count", "fan_count"] }),
          ).pipe(Effect.flatMap(decoded(FacebookPage)), Effect.mapError(mapFailure));

          const raw = yield* optional(
            onGraph(
              as,
              listPageInsights({
                page_id: pageId,
                metric: [
                  "page_impressions",
                  "page_impressions_unique",
                  "page_post_engagements",
                  "page_views_total",
                  "page_fans",
                  "page_fan_adds",
                  "page_fan_removes",
                  "page_video_views",
                ],
                period: "day",
                ...rangeBounds(range),
              }),
            ).pipe(Effect.flatMap(decoded(DeepInsights))),
          );

          interface PageDay {
            impressions: number | null;
            reach: number | null;
            postEngagements: number | null;
            pageViews: number | null;
            fans: number | null;
            fanAdds: number | null;
            fanRemoves: number | null;
            videoViews: number | null;
          }
          const byDay = new Map<string, PageDay>();
          const fieldByMetric: ReadonlyMap<string, keyof PageDay> = new Map([
            ["page_impressions", "impressions"],
            ["page_impressions_unique", "reach"],
            ["page_post_engagements", "postEngagements"],
            ["page_views_total", "pageViews"],
            ["page_fans", "fans"],
            ["page_fan_adds", "fanAdds"],
            ["page_fan_removes", "fanRemoves"],
            ["page_video_views", "videoViews"],
          ]);

          for (const metric of raw?.data ?? []) {
            const field = fieldByMetric.get(metric.name);
            if (field === undefined) continue;
            for (const entry of metric.values ?? []) {
              const date = dayKeyOf(entry.end_time);
              if (date === null) continue;
              const row = byDay.get(date) ?? {
                impressions: null,
                reach: null,
                postEngagements: null,
                pageViews: null,
                fans: null,
                fanAdds: null,
                fanRemoves: null,
                videoViews: null,
              };
              row[field] = countOf(entry.value);
              byDay.set(date, row);
            }
          }

          const daily = [...byDay.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, row]) => ({ date: CalendarDay.make(date), ...row }));

          return {
            followers: countOf(page.followers_count ?? page.fan_count),
            fans: countOf(page.fan_count),
            summary: {
              impressions: sumGiven(daily.map((d) => d.impressions)),
              reach: sumGiven(daily.map((d) => d.reach)),
              postEngagements: sumGiven(daily.map((d) => d.postEngagements)),
              pageViews: sumGiven(daily.map((d) => d.pageViews)),
              fanAdds: sumGiven(daily.map((d) => d.fanAdds)),
              fanRemoves: sumGiven(daily.map((d) => d.fanRemoves)),
              videoViews: sumGiven(daily.map((d) => d.videoViews)),
            },
            daily,
          };
        }),

      facebookPageDemographics: (call) =>
        Effect.gen(function* () {
          const as = facebookAs(call.secret);
          const pageId = call.secret.account?.id ?? "me";
          const raw = yield* onGraph(
            as,
            listPageInsights({
              page_id: pageId,
              metric: ["page_fans_country", "page_fans_city", "page_fans_gender_age"],
              period: "lifetime",
            }),
          ).pipe(Effect.flatMap(decoded(DeepInsights)), Effect.mapError(mapFailure));

          const latestMap = (name: string) =>
            recordOf(raw.data.find((each) => each.name === name)?.values?.at(-1)?.value);

          const countries = Object.entries(latestMap("page_fans_country"))
            .map(([code, count]) => ({ code, count }))
            .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
          const cities = Object.entries(latestMap("page_fans_city"))
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
          const ageGender = parseGenderAgeMap(latestMap("page_fans_gender_age"));

          return { ageGender, cities, countries };
        }),

      facebookPostReactions: (call, platformPostId) =>
        Effect.gen(function* () {
          const as = facebookAs(call.secret);
          const raw = yield* onGraph(
            as,
            listPagePostInsights({
              page_post_id: platformPostId,
              metric: ["post_reactions_by_type_total"],
            }),
          ).pipe(Effect.flatMap(decoded(DeepInsights)), Effect.mapError(mapFailure));

          const entry = raw.data.find((each) => each.name === "post_reactions_by_type_total");
          const value = entry?.values?.at(-1)?.value;
          if (!Predicate.isReadonlyObject(value)) {
            return {
              total: null,
              reactions: {
                like: null,
                love: null,
                wow: null,
                haha: null,
                sad: null,
                angry: null,
              },
            };
          }
          const map = recordOf(value);
          const reactions = {
            like: map["like"] ?? 0,
            love: map["love"] ?? 0,
            wow: map["wow"] ?? 0,
            haha: map["haha"] ?? 0,
            sad: map["sorry"] ?? 0,
            angry: map["anger"] ?? 0,
          };
          const total =
            reactions.like +
            reactions.love +
            reactions.wow +
            reactions.haha +
            reactions.sad +
            reactions.angry;
          return { total, reactions };
        }),
    };
  });
