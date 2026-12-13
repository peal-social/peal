import { fetchMultiDailyMetricsTimeSeriesLocations } from "@distilled.cloud/gcp/businessprofileperformance_v1";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { maxCount } from "peal-domain-analytics/Metrics";
import { PutOff, Unreadable } from "peal-domain-analytics/Reader.external";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import type { MetricsAdapter } from "../../Analytics/MetricsAdapters.ts";
import { type Failed, google } from "../Google/Gcp.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";

// A Business Profile location's numbers, through the Business Profile
// Performance API (`locations.fetchMultiDailyMetricsTimeSeries`, its
// reference read 2026-12-01): the days Google counted the location's
// views, its profile shown in Search and Maps, on mobile and desktop,
// summed. Google gives no count of followers, and local posts have no
// numbers Peal may read: a post's read is `unsupported`. Google's terms
// keep these numbers 30 days, which analytics' retention caps.

/** The impressions a location's views are the sum of. */
export const viewMetrics = [
  "BUSINESS_IMPRESSIONS_DESKTOP_MAPS",
  "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH",
  "BUSINESS_IMPRESSIONS_MOBILE_MAPS",
  "BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
] as const;

/** The days a read asks for, ending yesterday: Google counts a day a few days late, and keeps 30 at most here. */
const daysRead = 28;

const twoDigits = (value: number) => String(value).padStart(2, "0");

export const googleBusinessMetrics = Effect.gen(function* () {
  const http = yield* PlatformHttp;

  const adapter: MetricsAdapter = {
    post: () => Effect.fail(Unreadable.make({ reason: "unsupported" })),
    socialAccount: ({ secret }) =>
      Effect.gen(function* () {
        // `accounts/<a>/locations/<l>`: the Performance API names the location alone.
        const location = /locations\/[^/]+$/u.exec(secret.account?.id ?? "")?.[0];
        if (location === undefined) return yield* Unreadable.make({ reason: "paused" });
        const now = yield* DateTime.now;
        const end = DateTime.subtractDuration(now, Duration.days(1));
        const start = DateTime.subtractDuration(now, Duration.days(daysRead));
        const parts = (at: DateTime.Utc) => DateTime.toParts(at);
        const from = parts(start);
        const to = parts(end);
        const answer = yield* fetchMultiDailyMetricsTimeSeriesLocations({
          location,
          dailyMetrics: [...viewMetrics],
          "dailyRange.startDate.year": from.year,
          "dailyRange.startDate.month": from.month,
          "dailyRange.startDate.day": from.day,
          "dailyRange.endDate.year": to.year,
          "dailyRange.endDate.month": to.month,
          "dailyRange.endDate.day": to.day,
        }).pipe(
          google(secret.accessToken),
          Effect.provideService(PlatformHttp, http),
          Effect.mapError((failed: Failed) =>
            failed._tag === "Answered" && failed.status === 401 && failed.own
              ? TokenRefused.make()
              : PutOff.make(),
          ),
        );

        const views = new Map<string, number>();
        for (const multi of answer.multiDailyMetricTimeSeries ?? []) {
          for (const series of multi.dailyMetricTimeSeries ?? []) {
            for (const dated of series.timeSeries?.datedValues ?? []) {
              const { year, month, day } = dated.date ?? {};
              if (year === undefined || month === undefined || day === undefined) continue;
              const key = `${year}-${twoDigits(month)}-${twoDigits(day)}`;
              // A day Google has not counted yet has no value: it is not a zero.
              if (dated.value === undefined) continue;
              const value = /^\d{1,10}$/u.test(dated.value) ? Number(dated.value) : 0;
              views.set(key, Math.min(maxCount, (views.get(key) ?? 0) + value));
            }
          }
        }
        return {
          counters: { followers: null, following: null, posts: null },
          days: [...views.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .slice(-31)
            .map(([day, count]) => ({ day: CalendarDay.make(day), views: count, reach: null })),
        };
      }),
  };
  return adapter;
});
