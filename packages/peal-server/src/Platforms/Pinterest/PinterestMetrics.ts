import { getUserAccount, listPins } from "@distilled.cloud/pinterest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { maxCount } from "peal-domain-analytics/Metrics";
import { type PostFound, PutOff } from "peal-domain-analytics/Reader.external";
import type {
  ExternalPlatformPost,
  MetricsAdapter,
  ReadCall,
} from "../../Analytics/MetricsAdapters.ts";
import { bodyAs } from "../Exchange.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { answerAs } from "../SdkHttp.ts";
import {
  type Failed,
  failedOfAnswer,
  notFound,
  onPinterest,
  pinAnalytics,
  tokenRefused,
} from "./PinterestApi.ts";
import { type PinterestSettings, pinterestSettings } from "./PinterestSettings.ts";

// Pinterest's metrics: a Pin's analytics over the 90 days `pins/analytics`
// reads (impressions and saves over the window, comments and reactions
// over its life), and the account's counters (`user_account`). Saves
// count as shares (a save puts the Pin on someone's board), reactions as
// likes. Pinterest has no quotes. From the old server's
// `pinterest-metrics.ts`.

const pinId = /^\d{1,30}$/u;
const window = Duration.days(89);
const metricTypes = ["IMPRESSION", "SAVE", "TOTAL_COMMENTS", "TOTAL_REACTIONS"] as const;

// What the reader reads of Pinterest's answers: the analytics' counts per
// metric, per split (`all` where it is not split), and the account's counters.
const Counts = Schema.Record(Schema.String, Schema.Finite);
const Analytics = Schema.Record(
  Schema.String,
  Schema.Struct({
    lifetime_metrics: Counts.pipe(Schema.NullOr, Schema.optional),
    summary_metrics: Counts.pipe(Schema.NullOr, Schema.optional),
  }),
);
const Counters = Schema.Struct({
  follower_count: Schema.Finite.pipe(Schema.NullOr, Schema.optional),
  following_count: Schema.Finite.pipe(Schema.NullOr, Schema.optional),
  pin_count: Schema.Finite.pipe(Schema.NullOr, Schema.optional),
});
const PinList = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      created_at: Schema.optional(Schema.String),
    }),
  ),
});

const countOf = (
  counts: Readonly<Record<string, number | undefined>> | null | undefined,
  name: string,
): number | null => {
  const value = counts?.[name];
  return value === undefined || !Number.isFinite(value) || value < 0
    ? null
    : Math.min(Math.round(value), maxCount);
};

export const pinterestMetrics = (settings: PinterestSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;

    /** Pinterest's own 401 is the token's; anything else that failed puts the read off. */
    const putOff = (failed: Failed) => (tokenRefused(failed) ? TokenRefused.make() : PutOff.make());

    const post = (call: ReadCall & { readonly platformPostId: string }) =>
      Effect.gen(function* () {
        if (!pinId.test(call.platformPostId)) return { _tag: "Missing" } satisfies PostFound;
        const today = yield* DateTime.now;
        const day = (at: DateTime.Utc) => DateTime.formatIsoDateUtc(at);
        // No answer says nothing of the Pin: the read is put off.
        const answer = yield* pinAnalytics(
          http,
          settings,
          call.secret.accessToken,
          call.platformPostId,
          {
            start_date: day(DateTime.subtractDuration(today, window)),
            end_date: day(today),
            metric_types: metricTypes,
          },
        ).pipe(Effect.mapError(() => PutOff.make()));
        if (answer.status !== 200) {
          const failed = failedOfAnswer(answer);
          if (tokenRefused(failed)) return yield* TokenRefused.make();
          if (answer.status === 429 || answer.status >= 500) return yield* PutOff.make();
          return { _tag: notFound(failed) ? "Missing" : "Failed" } satisfies PostFound;
        }

        const splits = bodyAs(Analytics)(answer);
        if (Option.isNone(splits)) return { _tag: "Failed" } satisfies PostFound;
        const metrics = splits.value["all"] ?? Object.values(splits.value)[0];
        if (metrics === undefined) return { _tag: "Failed" } satisfies PostFound;
        const { lifetime_metrics: lifetime, summary_metrics: summary } = metrics;
        const overLife = (name: string) => countOf(lifetime, name) ?? countOf(summary, name) ?? 0;
        const counted: PostFound = {
          _tag: "Counted",
          metrics: {
            likes: overLife("TOTAL_REACTIONS"),
            comments: overLife("TOTAL_COMMENTS"),
            shares: countOf(summary, "SAVE") ?? 0,
            quotes: null,
            impressions: countOf(summary, "IMPRESSION"),
            clicks: null,
            reach: null,
            saves: countOf(summary, "SAVE"),
            views: null,
          },
        };
        return counted;
      });

    const socialAccount = (call: ReadCall) =>
      Effect.gen(function* () {
        const counters = yield* getUserAccount({}).pipe(
          answerAs(Counters),
          onPinterest(settings, call.secret.accessToken),
          Effect.mapError(putOff),
          Effect.provideService(PlatformHttp, http),
        );

        const given = (value: number | null | undefined) =>
          value === undefined || value === null || value < 0
            ? null
            : Math.min(Math.round(value), maxCount);
        return {
          counters: {
            followers: given(counters.follower_count),
            following: given(counters.following_count),
            posts: given(counters.pin_count),
          },
          days: [],
        };
      });

    const listPosts = (call: ReadCall & { readonly limit: number }) =>
      listPins({ page_size: Math.min(call.limit, 50) }).pipe(
        answerAs(PinList),
        onPinterest(settings, call.secret.accessToken),
        Effect.mapBoth({
          onFailure: putOff,
          onSuccess: (list): ReadonlyArray<ExternalPlatformPost> =>
            list.items.flatMap((item): ReadonlyArray<ExternalPlatformPost> => {
              const millis =
                item.created_at === undefined ? Number.NaN : Date.parse(item.created_at);
              if (!pinId.test(item.id) || Number.isNaN(millis)) return [];
              return [
                {
                  platformPostId: item.id,
                  permalink: `https://www.pinterest.com/pin/${item.id}/`,
                  publishedAt: DateTime.makeUnsafe(millis),
                  metrics: null,
                },
              ];
            }),
        }),
        Effect.provideService(PlatformHttp, http),
      );

    const adapter: MetricsAdapter = { post, socialAccount, listPosts };
    return adapter;
  });

/** The metrics registry's entry: Pinterest's reader where the operator registered an app. */
export const pinterestMetricsEntry = Effect.gen(function* () {
  const settings = yield* pinterestSettings;

  return settings === null ? {} : { pinterest: yield* pinterestMetrics(settings) };
}).pipe(Effect.orDie);
