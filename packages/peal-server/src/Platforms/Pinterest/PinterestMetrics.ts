import { getPinAnalytics, getUserAccount } from "@distilled.cloud/pinterest";
import { maxCount } from "peal-domain-analytics/Metrics";
import { type PostFound, PutOff } from "peal-domain-analytics/Reader.external";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type { MetricsAdapter, ReadCall } from "../../Analytics/MetricsAdapters.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { type Failed, notFound, onPinterest, tokenRefused } from "./PinterestApi.ts";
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

const countOf = (counts: Readonly<Record<string, number | undefined>> | null | undefined, name: string): number | null => {
  const value = counts?.[name];
  return value === undefined || !Number.isFinite(value) || value < 0 ? null : Math.min(Math.round(value), maxCount);
};

export const pinterestMetrics = (settings: PinterestSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;

    /** Pinterest's own 401 is the token's; anything else that failed puts the read off. */
    const putOff = (failed: Failed) => (tokenRefused(failed) ? new TokenRefused() : new PutOff());

    const post = (call: ReadCall & { readonly platformPostId: string }) =>
      Effect.gen(function* () {
        if (!pinId.test(call.platformPostId)) return { _tag: "Missing" } satisfies PostFound;
        const today = yield* DateTime.now;
        const day = (at: DateTime.Utc) => DateTime.formatIsoDateUtc(at);
        const read = yield* getPinAnalytics({
          pin_id: call.platformPostId,
          start_date: day(DateTime.subtractDuration(today, window)),
          end_date: day(today),
          metric_types: [...metricTypes],
        }).pipe(
          onPinterest(settings, call.secret.accessToken),
          Effect.map((splits) => ({ _tag: "Read" as const, splits })),
          Effect.catch((failed: Failed): Effect.Effect<{ readonly _tag: "Missing" | "Failed" }, TokenRefused | PutOff> =>
            tokenRefused(failed)
              ? Effect.fail(new TokenRefused())
              : failed._tag === "Answered" && (failed.status === 429 || failed.status >= 500)
                ? Effect.fail(new PutOff())
                : Effect.succeed({ _tag: notFound(failed) ? ("Missing" as const) : ("Failed" as const) }),
          ),
          Effect.provideService(PlatformHttp, http),
        );
        if (read._tag !== "Read") return { _tag: read._tag } satisfies PostFound;
        const metrics = read.splits["all"] ?? Object.values(read.splits)[0];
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
          },
        };
        return counted;
      });

    const socialAccount = (call: ReadCall) =>
      Effect.gen(function* () {
        const counters = yield* getUserAccount({}).pipe(
          onPinterest(settings, call.secret.accessToken),
          Effect.mapError(putOff),
          Effect.provideService(PlatformHttp, http),
        );
        const given = (value: number | null | undefined) =>
          value === undefined || value === null || value < 0 ? null : Math.min(Math.round(value), maxCount);
        return { counters: { followers: given(counters.follower_count), following: given(counters.following_count), posts: given(counters.pin_count) }, days: [] };
      });

    const adapter: MetricsAdapter = { post, socialAccount };
    return adapter;
  });

/** The metrics registry's entry: Pinterest's reader where the operator registered an app. */
export const pinterestMetricsEntry = Effect.gen(function* () {
  const settings = yield* pinterestSettings;
  return settings === null ? {} : { pinterest: yield* pinterestMetrics(settings) };
}).pipe(Effect.orDie);
