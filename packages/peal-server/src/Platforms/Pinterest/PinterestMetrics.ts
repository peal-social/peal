import { maxCount } from "peal-domain-analytics/Metrics";
import { type PostFound, PutOff } from "peal-domain-analytics/Reader.external";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { MetricsAdapter, ReadCall } from "../../Analytics/MetricsAdapters.ts";
import { bodyAs } from "../Exchange.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { pinterestCodeOf, pinterestRest } from "./PinterestRest.ts";
import { type PinterestSettings, pinterestSettings } from "./PinterestSettings.ts";

// Pinterest's metrics: a Pin's analytics over the 90 days `pins/analytics`
// reads (impressions and saves over the window, comments and reactions
// over its life), and the account's counters (`user_account`). Saves
// count as shares (a save puts the Pin on someone's board), reactions as
// likes. Pinterest has no quotes. From the old server's
// `pinterest-metrics.ts`.

const pinId = /^\d{1,30}$/u;
const window = Duration.days(89);
const metricTypes = "IMPRESSION,SAVE,TOTAL_COMMENTS,TOTAL_REACTIONS";

const Counts = Schema.Record(Schema.String, Schema.Number);
const Split = Schema.Struct({ lifetime_metrics: Schema.optional(Schema.NullOr(Counts)), summary_metrics: Schema.optional(Schema.NullOr(Counts)) });
const Analytics = Schema.Record(Schema.String, Split);
const Account = Schema.Struct({
  follower_count: Schema.optional(Schema.Number),
  following_count: Schema.optional(Schema.Number),
  pin_count: Schema.optional(Schema.Number),
});

const countOf = (counts: Readonly<Record<string, number>> | null | undefined, name: string): number | null => {
  const value = counts?.[name];
  return value === undefined || !Number.isFinite(value) || value < 0 ? null : Math.min(Math.round(value), maxCount);
};

export const pinterestMetrics = (settings: PinterestSettings) =>
  Effect.gen(function* () {
    const rest = pinterestRest(yield* PlatformHttp, settings);

    /** Pinterest's own 401 is the token's; a 429, a 5xx, no answer or a page on the way puts the read off. */
    const read = (call: ReadCall, path: string, query: Readonly<Record<string, string>> = {}) =>
      Effect.gen(function* () {
        const answer = yield* rest.get(call.secret.accessToken, path, query).pipe(Effect.mapError(() => new PutOff()));
        if (answer.status === 401 && pinterestCodeOf(answer) !== null) return yield* new TokenRefused();
        if (answer.status === 429 || answer.status >= 500) return yield* new PutOff();
        return answer;
      });

    const post = (call: ReadCall & { readonly platformPostId: string }) =>
      Effect.gen(function* () {
        if (!pinId.test(call.platformPostId)) return { _tag: "Missing" } satisfies PostFound;
        const today = yield* DateTime.now;
        const day = (at: DateTime.Utc) => DateTime.formatIsoDateUtc(at);
        const answer = yield* read(call, `/v5/pins/${call.platformPostId}/analytics`, {
          start_date: day(DateTime.subtractDuration(today, window)),
          end_date: day(today),
          metric_types: metricTypes,
        });
        if (answer.status === 404) return { _tag: "Missing" } satisfies PostFound;
        if (answer.status !== 200) return { _tag: "Failed" } satisfies PostFound;
        const splits = bodyAs(Analytics)(answer);
        const metrics = Option.flatMap(splits, (each) => Option.fromNullishOr(each["all"] ?? Object.values(each)[0]));
        if (Option.isNone(metrics)) return { _tag: "Failed" } satisfies PostFound;
        const { lifetime_metrics: lifetime, summary_metrics: summary } = metrics.value;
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
        const answer = yield* read(call, "/v5/user_account");
        if (answer.status !== 200) return yield* new PutOff();
        const found = bodyAs(Account)(answer);
        if (Option.isNone(found)) return yield* new PutOff();
        const counters = found.value;
        const given = (value: number | undefined) => (value === undefined || value < 0 ? null : Math.min(Math.round(value), maxCount));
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
