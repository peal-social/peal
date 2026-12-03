import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { maxCount, type SocialAccountDay } from "peal-domain-analytics/Metrics";
import { type PostFound, PutOff, Unreadable } from "peal-domain-analytics/Reader.external";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import type { MetricsAdapter, ReadCall } from "../../Analytics/MetricsAdapters.ts";
import { bodyAs } from "../Exchange.ts";
import { type PlatformAnswer, PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { envelopeOf, isProfileId, type SnapchatSettings, succeeded } from "./SnapchatApi.ts";
import { snapchatSettings } from "./SnapchatSettings.ts";

// Snapchat Public Profile API metrics reader (`views`, `reach`, `shares`,
// plus `favorites` -> likes and `comments` where reported, and account
// `subscriber_count`). Preserves `null` vs `0`: unreported counts stay null.
//
// SDK gap: no `@distilled.cloud/snapchat` package exists for the Snapchat
// Public Profile API; kept consumer-side over `PlatformHttp` until verified
// against real wire responses.

const StatCounters = Schema.Struct({
  views: Schema.optional(Schema.Number),
  reach: Schema.optional(Schema.Number),
  shares: Schema.optional(Schema.Number),
  favorites: Schema.optional(Schema.Number),
  likes: Schema.optional(Schema.Number),
  comments: Schema.optional(Schema.Number),
});

const SpotlightStatsResponse = Schema.Struct({
  request_status: Schema.String,
  total_stats: Schema.Struct({
    total_stat: Schema.optional(
      Schema.Struct({
        stats: Schema.optional(StatCounters),
      }),
    ),
    stats: Schema.optional(StatCounters),
  }).pipe(Schema.Array, Schema.optional),
  stats: Schema.optional(StatCounters),
});

const PublicProfileResponse = Schema.Struct({
  request_status: Schema.String,
  public_profile: Schema.optional(
    Schema.Struct({
      subscriber_count: Schema.optional(Schema.Number),
      subscribers_count: Schema.optional(Schema.Number),
    }),
  ),
});

const ProfileStatsResponse = Schema.Struct({
  request_status: Schema.String,
  timeseries_stats: Schema.Struct({
    timeseries_stat: Schema.optional(
      Schema.Struct({
        timeseries: Schema.Struct({
          start_time: Schema.optional(Schema.String),
          stats: Schema.optional(StatCounters),
        }).pipe(Schema.Array, Schema.optional),
      }),
    ),
  }).pipe(Schema.Array, Schema.optional),
});

const countOf = (value: number | undefined): number | null =>
  value === undefined || !Number.isFinite(value) || value < 0
    ? null
    : Math.min(Math.round(value), maxCount);

const refusedRead = (answer: PlatformAnswer): TokenRefused | PutOff | Unreadable => {
  if (answer.status >= 500 || answer.status === 429) return PutOff.make();
  if (
    answer.status === 401 &&
    (answer.headers["www-authenticate"] ?? "").includes("invalid_token")
  ) {
    return TokenRefused.make();
  }
  const envelope = envelopeOf(answer);
  if (Option.isNone(envelope)) {
    return answer.status === 401 ? TokenRefused.make() : PutOff.make();
  }
  if (answer.status === 401 || answer.status === 403) {
    return Unreadable.make({ reason: "paused" });
  }
  return PutOff.make();
};

const postIdPattern = /^[\w-]{1,128}$/u;

/** Snapchat Public Profile API metrics reader (`views`, `reach`, `shares`). */
export const snapchatMetrics = (
  settings: SnapchatSettings,
): Effect.Effect<MetricsAdapter, never, PlatformHttp> =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;

    const getSnap = (
      accessToken: string,
      path: string,
      query?: Readonly<Record<string, string>>,
    ) => {
      const url = new URL(path, settings.api);
      if (query !== undefined) {
        url.search = new URLSearchParams(query).toString();
      }
      return http
        .send({
          url,
          method: "GET",
          headers: {
            authorization: `Bearer ${accessToken}`,
            accept: "application/json",
          },
          body: null,
        })
        .pipe(Effect.mapError(() => PutOff.make()));
    };

    const adapter: MetricsAdapter = {
      post: ({ secret, platformPostId }: ReadCall & { readonly platformPostId: string }) =>
        Effect.gen(function* () {
          const profileId = secret.account?.id ?? "";
          if (!isProfileId(profileId)) return yield* Unreadable.make({ reason: "paused" });
          if (!postIdPattern.test(platformPostId)) return { _tag: "Missing" } satisfies PostFound;

          const answer = yield* getSnap(
            secret.accessToken,
            `/v1/public_profiles/${profileId}/spotlights/${encodeURIComponent(platformPostId)}/stats`,
            { fields: "views,reach,shares,favorites,comments" },
          );
          if (answer.status === 404) return { _tag: "Missing" } satisfies PostFound;
          const envelope = envelopeOf(answer);
          if (answer.status !== 200 || Option.isNone(envelope) || !succeeded(envelope.value)) {
            return yield* refusedRead(answer);
          }

          const decoded = bodyAs(SpotlightStatsResponse)(answer);
          if (Option.isNone(decoded)) return { _tag: "Failed" } satisfies PostFound;
          const first = decoded.value.total_stats?.[0];
          const stats = first?.total_stat?.stats ?? first?.stats ?? decoded.value.stats;
          if (stats === undefined) return { _tag: "Failed" } satisfies PostFound;

          const views = countOf(stats.views);
          const reach = countOf(stats.reach);
          const shares = countOf(stats.shares) ?? 0;
          const likes = countOf(stats.favorites ?? stats.likes) ?? 0;
          const comments = countOf(stats.comments) ?? 0;

          return {
            _tag: "Counted",
            metrics: {
              likes,
              comments,
              shares,
              quotes: null,
              impressions: views,
              clicks: null,
              reach,
              saves: null,
              views,
            },
          } satisfies PostFound;
        }),

      socialAccount: ({ secret }: ReadCall) =>
        Effect.gen(function* () {
          const profileId = secret.account?.id ?? "";
          if (!isProfileId(profileId)) return yield* Unreadable.make({ reason: "paused" });

          const profileAnswer = yield* getSnap(
            secret.accessToken,
            `/v1/public_profiles/${profileId}`,
          );
          const profileEnv = envelopeOf(profileAnswer);
          if (
            profileAnswer.status !== 200 ||
            Option.isNone(profileEnv) ||
            !succeeded(profileEnv.value)
          ) {
            return yield* refusedRead(profileAnswer);
          }
          const profile = bodyAs(PublicProfileResponse)(profileAnswer);
          const followers = Option.match(profile, {
            onNone: () => null,
            onSome: (body) =>
              countOf(
                body.public_profile?.subscriber_count ?? body.public_profile?.subscribers_count,
              ),
          });

          const days: Array<SocialAccountDay> = [];
          const statsAnswer = yield* getSnap(
            secret.accessToken,
            `/v1/public_profiles/${profileId}/stats`,
            { granularity: "DAY", fields: "views,reach" },
          ).pipe(Effect.orElseSucceed(() => null));

          if (statsAnswer !== null && statsAnswer.status === 200) {
            const parsed = bodyAs(ProfileStatsResponse)(statsAnswer);
            if (
              Option.isSome(parsed) &&
              succeeded({ request_status: parsed.value.request_status })
            ) {
              for (const bucket of parsed.value.timeseries_stats ?? []) {
                for (const point of bucket.timeseries_stat?.timeseries ?? []) {
                  const dayKey = point.start_time?.slice(0, 10);
                  if (dayKey === undefined || !/^\d{4}-\d{2}-\d{2}$/u.test(dayKey)) continue;
                  days.push({
                    day: CalendarDay.make(dayKey),
                    views: countOf(point.stats?.views),
                    reach: countOf(point.stats?.reach),
                  });
                }
              }
            }
          }

          return {
            counters: { followers, following: null, posts: null },
            days: days.toSorted((a, b) => a.day.localeCompare(b.day)).slice(-31),
          };
        }),
    };

    return adapter;
  });

/** Snapchat's entry in the real metrics registry, when Snap's app credentials are set. */
export const snapchatMetricsEntry = snapchatSettings.pipe(
  Effect.flatMap((settings) =>
    settings === null
      ? Effect.succeed({})
      : Effect.map(snapchatMetrics(settings), (reader) => ({ snapchat: reader })),
  ),
  Effect.orDie,
);
