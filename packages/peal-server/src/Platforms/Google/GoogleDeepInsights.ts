import {
  fetchMultiDailyMetricsTimeSeriesLocations,
  listLocationsSearchkeywordsImpressionsMonthly,
} from "@distilled.cloud/gcp/businessprofileperformance_v1";
import { queryReports } from "@distilled.cloud/gcp/youtubeAnalytics_v2";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { maxCount } from "peal-domain-analytics/Metrics";
import type { Range } from "peal-domain-analytics/Range";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import type { LiveReadError } from "../../Analytics/LiveInsights.ts";
import type { ReadCall } from "../../Analytics/MetricsAdapters.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { type Failed, google } from "./Gcp.ts";

// Live deep-insight readers for YouTube Analytics (`youtubeAnalytics_v2`) and
// Google Business Profile Performance (`businessprofileperformance_v1`), over
// `@distilled.cloud/gcp` and `Google/Gcp.ts`. Preserves `null` vs `0`.

const gbpPerformanceMetrics = [
  "BUSINESS_IMPRESSIONS_DESKTOP_MAPS",
  "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH",
  "BUSINESS_IMPRESSIONS_MOBILE_MAPS",
  "BUSINESS_IMPRESSIONS_MOBILE_SEARCH",
  "CALL_CLICKS",
  "WEBSITE_CLICKS",
  "BUSINESS_DIRECTION_REQUESTS",
  "BUSINESS_CONVERSATIONS",
] as const;

const mapGcpFailure = (failed: Failed): LiveReadError => {
  if (failed._tag !== "Answered") return { _tag: "LiveUnavailable" };
  if (failed.status === 401 && failed.own) return TokenRefused.make();
  if (failed.status === 403) return { _tag: "LiveAuthOrScope" };
  if (failed.status === 404) return { _tag: "LiveNotFound" };
  if (failed.status === 429) {
    return {
      _tag: "LiveRateLimited",
      ...(failed.retryAfterMillis === null
        ? {}
        : { retryAfterSeconds: Math.max(1, Math.ceil(failed.retryAfterMillis / 1000)) }),
    };
  }
  return { _tag: "LiveUnavailable" };
};

const CellValueSchema = Schema.Union([Schema.String, Schema.Finite]);
type CellValue = typeof CellValueSchema.Type | undefined;
const decodeCellValue = Schema.decodeUnknownOption(CellValueSchema);

const intOf = (value: CellValue): number | null => {
  if (Predicate.isNumber(value) && Number.isFinite(value)) {
    return Math.min(Math.max(0, Math.round(value)), maxCount);
  }
  if (Predicate.isString(value) && /^\d{1,12}$/u.test(value)) {
    return Math.min(Number(value), maxCount);
  }
  return null;
};

const numOf = (value: CellValue): number | null =>
  Predicate.isNumber(value) && Number.isFinite(value) ? Math.round(value * 10_000) / 10_000 : null;

const strOf = (value: CellValue): string | null => (Predicate.isString(value) ? value : null);

const sumGiven = (values: ReadonlyArray<number | null>): number | null =>
  values.some((each) => each !== null)
    ? values.reduce<number>((sum, each) => sum + (each ?? 0), 0)
    : null;

const twoDigits = (value: number) => String(value).padStart(2, "0");

const parseDayParts = (day: CalendarDay) => ({
  year: Number(day.slice(0, 4)),
  month: Number(day.slice(5, 7)),
  day: Number(day.slice(8, 10)),
});

export interface YouTubeChannelInsightsData {
  readonly views: number | null;
  readonly estimatedMinutesWatched: number | null;
  readonly averageViewDurationSeconds: number | null;
  readonly averageViewPercentage: number | null;
  readonly likes: number | null;
  readonly dislikes: number | null;
  readonly comments: number | null;
  readonly shares: number | null;
  readonly subscribersGained: number | null;
  readonly subscribersLost: number | null;
  readonly netSubscribers: number | null;
}

export interface YouTubeDailyViewRow {
  readonly date: CalendarDay;
  readonly views: number | null;
  readonly estimatedMinutesWatched: number | null;
  readonly likes: number | null;
  readonly comments: number | null;
  readonly shares: number | null;
  readonly subscribersGained: number | null;
  readonly subscribersLost: number | null;
}

export interface YouTubeRetentionPoint {
  readonly elapsedVideoTimeRatio: number;
  readonly audienceWatchRatio: number | null;
  readonly relativeRetentionPerformance: number | null;
}

export interface YouTubeDemographicsData {
  readonly ageGender: ReadonlyArray<{
    readonly ageGroup: string;
    readonly gender: string;
    readonly viewerPercentage: number;
  }>;
  readonly countries: ReadonlyArray<{
    readonly code: string;
    readonly views: number | null;
    readonly estimatedMinutesWatched: number | null;
  }>;
}

export interface GoogleBusinessPerformanceDay {
  readonly date: CalendarDay;
  readonly desktopMapsImpressions: number | null;
  readonly desktopSearchImpressions: number | null;
  readonly mobileMapsImpressions: number | null;
  readonly mobileSearchImpressions: number | null;
  readonly totalImpressions: number | null;
  readonly callClicks: number | null;
  readonly websiteClicks: number | null;
  readonly directionRequests: number | null;
  readonly conversations: number | null;
}

export interface GoogleBusinessPerformanceData {
  readonly summary: Omit<GoogleBusinessPerformanceDay, "date">;
  readonly daily: ReadonlyArray<GoogleBusinessPerformanceDay>;
}

export interface GoogleBusinessSearchKeyword {
  readonly keyword: string;
  readonly impressions: number | null;
  readonly threshold: number | null;
}

export interface GoogleDeepInsightsReader {
  readonly youtubeChannelInsights: (
    call: ReadCall,
    range: Range,
  ) => Effect.Effect<YouTubeChannelInsightsData, LiveReadError>;
  readonly youtubeDailyViews: (
    call: ReadCall,
    range: Range,
  ) => Effect.Effect<ReadonlyArray<YouTubeDailyViewRow>, LiveReadError>;
  readonly youtubeVideoRetention: (
    call: ReadCall,
    options: { readonly videoId: string; readonly range: Range },
  ) => Effect.Effect<ReadonlyArray<YouTubeRetentionPoint>, LiveReadError>;
  readonly youtubeDemographics: (
    call: ReadCall,
    range: Range,
  ) => Effect.Effect<YouTubeDemographicsData, LiveReadError>;
  readonly googleBusinessPerformance: (
    call: ReadCall,
    range: Range,
  ) => Effect.Effect<GoogleBusinessPerformanceData, LiveReadError>;
  readonly googleBusinessSearchKeywords: (
    call: ReadCall,
    options: { readonly range: Range; readonly limit: number },
  ) => Effect.Effect<ReadonlyArray<GoogleBusinessSearchKeyword>, LiveReadError>;
}

const gbpLocationOf = (call: ReadCall): string | undefined =>
  /locations\/[^/]+$/u.exec(call.secret.account?.id ?? "")?.[0];

export const googleDeepInsights: Effect.Effect<GoogleDeepInsightsReader, never, PlatformHttp> =
  Effect.gen(function* () {
    const http = yield* PlatformHttp;

    const runGcp = <A, E extends { readonly _tag: string }, R>(
      call: ReadCall,
      effect: Effect.Effect<A, E, R>,
    ) =>
      effect.pipe(
        google(call.secret.accessToken),
        Effect.provideService(PlatformHttp, http),
        Effect.mapError(mapGcpFailure),
      );

    const rowMap = (
      headers: ReadonlyArray<{ readonly name?: string | undefined }>,
      row: ReadonlyArray<unknown>,
    ) => {
      const out: Record<string, CellValue> = {};
      for (let i = 0; i < headers.length; i += 1) {
        const name = headers[i]?.name;
        if (name !== undefined) out[name] = Option.getOrUndefined(decodeCellValue(row[i]));
      }
      return out;
    };

    return {
      youtubeChannelInsights: (call, range) =>
        runGcp(
          call,
          queryReports({
            ids: "channel==MINE",
            startDate: range.from,
            endDate: range.to,
            metrics:
              "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,dislikes,comments,shares,subscribersGained,subscribersLost",
          }),
        ).pipe(
          Effect.map((response): YouTubeChannelInsightsData => {
            const first = response.rows?.[0];
            if (first === undefined) {
              return {
                views: null,
                estimatedMinutesWatched: null,
                averageViewDurationSeconds: null,
                averageViewPercentage: null,
                likes: null,
                dislikes: null,
                comments: null,
                shares: null,
                subscribersGained: null,
                subscribersLost: null,
                netSubscribers: null,
              };
            }
            const map = rowMap(response.columnHeaders ?? [], first);
            const gained = intOf(map["subscribersGained"]);
            const lost = intOf(map["subscribersLost"]);
            return {
              views: intOf(map["views"]),
              estimatedMinutesWatched: intOf(map["estimatedMinutesWatched"]),
              averageViewDurationSeconds: numOf(map["averageViewDuration"]),
              averageViewPercentage: numOf(map["averageViewPercentage"]),
              likes: intOf(map["likes"]),
              dislikes: intOf(map["dislikes"]),
              comments: intOf(map["comments"]),
              shares: intOf(map["shares"]),
              subscribersGained: gained,
              subscribersLost: lost,
              netSubscribers: gained !== null && lost !== null ? gained - lost : null,
            };
          }),
        ),

      youtubeDailyViews: (call, range) =>
        runGcp(
          call,
          queryReports({
            ids: "channel==MINE",
            startDate: range.from,
            endDate: range.to,
            dimensions: "day",
            metrics:
              "views,estimatedMinutesWatched,likes,comments,shares,subscribersGained,subscribersLost",
            sort: "day",
          }),
        ).pipe(
          Effect.map((response): ReadonlyArray<YouTubeDailyViewRow> => {
            const headers = response.columnHeaders ?? [];
            return (response.rows ?? []).flatMap((row): ReadonlyArray<YouTubeDailyViewRow> => {
              const map = rowMap(headers, row);
              const date = strOf(map["day"]);
              if (date === null || !/^\d{4}-\d{2}-\d{2}$/u.test(date)) return [];
              return [
                {
                  date: CalendarDay.make(date),
                  views: intOf(map["views"]),
                  estimatedMinutesWatched: intOf(map["estimatedMinutesWatched"]),
                  likes: intOf(map["likes"]),
                  comments: intOf(map["comments"]),
                  shares: intOf(map["shares"]),
                  subscribersGained: intOf(map["subscribersGained"]),
                  subscribersLost: intOf(map["subscribersLost"]),
                },
              ];
            });
          }),
        ),

      youtubeVideoRetention: (call, { videoId, range }) =>
        runGcp(
          call,
          queryReports({
            ids: "channel==MINE",
            startDate: range.from,
            endDate: range.to,
            dimensions: "elapsedVideoTimeRatio",
            filters: `video==${videoId}`,
            metrics: "audienceWatchRatio,relativeRetentionPerformance",
            sort: "elapsedVideoTimeRatio",
          }),
        ).pipe(
          Effect.map((response): ReadonlyArray<YouTubeRetentionPoint> => {
            const headers = response.columnHeaders ?? [];
            return (response.rows ?? []).flatMap((row): ReadonlyArray<YouTubeRetentionPoint> => {
              const map = rowMap(headers, row);
              const ratio = numOf(map["elapsedVideoTimeRatio"]);
              if (ratio === null) return [];
              return [
                {
                  elapsedVideoTimeRatio: ratio,
                  audienceWatchRatio: numOf(map["audienceWatchRatio"]),
                  relativeRetentionPerformance: numOf(map["relativeRetentionPerformance"]),
                },
              ];
            });
          }),
        ),

      youtubeDemographics: (call, range) =>
        Effect.gen(function* () {
          const [ageGenderRes, countryRes] = yield* Effect.all(
            [
              runGcp(
                call,
                queryReports({
                  ids: "channel==MINE",
                  startDate: range.from,
                  endDate: range.to,
                  dimensions: "ageGroup,gender",
                  metrics: "viewerPercentage",
                  sort: "-viewerPercentage",
                }),
              ),
              runGcp(
                call,
                queryReports({
                  ids: "channel==MINE",
                  startDate: range.from,
                  endDate: range.to,
                  dimensions: "country",
                  metrics: "views,estimatedMinutesWatched",
                  sort: "-views",
                  maxResults: 25,
                }),
              ),
            ],
            { concurrency: 1 },
          );

          const agHeaders = ageGenderRes.columnHeaders ?? [];
          const ageGender = (ageGenderRes.rows ?? []).flatMap((row) => {
            const map = rowMap(agHeaders, row);
            const ageGroup = strOf(map["ageGroup"]);
            const gender = strOf(map["gender"]);
            const viewerPercentage = numOf(map["viewerPercentage"]);
            return ageGroup === null || gender === null || viewerPercentage === null
              ? []
              : [{ ageGroup, gender, viewerPercentage }];
          });

          const cHeaders = countryRes.columnHeaders ?? [];
          const countries = (countryRes.rows ?? []).flatMap((row) => {
            const map = rowMap(cHeaders, row);
            const code = strOf(map["country"]);
            return code === null
              ? []
              : [
                  {
                    code,
                    views: intOf(map["views"]),
                    estimatedMinutesWatched: intOf(map["estimatedMinutesWatched"]),
                  },
                ];
          });

          return { ageGender, countries };
        }),

      googleBusinessPerformance: (call, range) =>
        Effect.gen(function* () {
          const location = gbpLocationOf(call);
          if (location === undefined)
            return yield* Effect.fail<LiveReadError>({ _tag: "LiveAuthOrScope" });
          const from = parseDayParts(range.from);
          const to = parseDayParts(range.to);
          const answer = yield* runGcp(
            call,
            fetchMultiDailyMetricsTimeSeriesLocations({
              location,
              dailyMetrics: [...gbpPerformanceMetrics],
              "dailyRange.startDate.year": from.year,
              "dailyRange.startDate.month": from.month,
              "dailyRange.startDate.day": from.day,
              "dailyRange.endDate.year": to.year,
              "dailyRange.endDate.month": to.month,
              "dailyRange.endDate.day": to.day,
            }),
          );

          type MutableDay = {
            desktopMapsImpressions: number | null;
            desktopSearchImpressions: number | null;
            mobileMapsImpressions: number | null;
            mobileSearchImpressions: number | null;
            callClicks: number | null;
            websiteClicks: number | null;
            directionRequests: number | null;
            conversations: number | null;
          };
          const byDay = new Map<string, MutableDay>();
          const fieldByMetric: ReadonlyMap<string, keyof MutableDay> = new Map([
            ["BUSINESS_IMPRESSIONS_DESKTOP_MAPS", "desktopMapsImpressions"],
            ["BUSINESS_IMPRESSIONS_DESKTOP_SEARCH", "desktopSearchImpressions"],
            ["BUSINESS_IMPRESSIONS_MOBILE_MAPS", "mobileMapsImpressions"],
            ["BUSINESS_IMPRESSIONS_MOBILE_SEARCH", "mobileSearchImpressions"],
            ["CALL_CLICKS", "callClicks"],
            ["WEBSITE_CLICKS", "websiteClicks"],
            ["BUSINESS_DIRECTION_REQUESTS", "directionRequests"],
            ["BUSINESS_CONVERSATIONS", "conversations"],
          ]);

          for (const multi of answer.multiDailyMetricTimeSeries ?? []) {
            for (const series of multi.dailyMetricTimeSeries ?? []) {
              const field =
                series.dailyMetric === undefined
                  ? undefined
                  : fieldByMetric.get(series.dailyMetric);
              if (field === undefined) continue;
              for (const dated of series.timeSeries?.datedValues ?? []) {
                const { year, month, day } = dated.date ?? {};
                if (year === undefined || month === undefined || day === undefined) continue;
                const value = intOf(dated.value);
                if (value === null) continue;
                const key = `${year}-${twoDigits(month)}-${twoDigits(day)}`;
                const row = byDay.get(key) ?? {
                  desktopMapsImpressions: null,
                  desktopSearchImpressions: null,
                  mobileMapsImpressions: null,
                  mobileSearchImpressions: null,
                  callClicks: null,
                  websiteClicks: null,
                  directionRequests: null,
                  conversations: null,
                };
                row[field] = value;
                byDay.set(key, row);
              }
            }
          }

          const daily: Array<GoogleBusinessPerformanceDay> = [...byDay.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, row]) => ({
              date: CalendarDay.make(date),
              ...row,
              totalImpressions: sumGiven([
                row.desktopMapsImpressions,
                row.desktopSearchImpressions,
                row.mobileMapsImpressions,
                row.mobileSearchImpressions,
              ]),
            }));

          return {
            summary: {
              desktopMapsImpressions: sumGiven(daily.map((d) => d.desktopMapsImpressions)),
              desktopSearchImpressions: sumGiven(daily.map((d) => d.desktopSearchImpressions)),
              mobileMapsImpressions: sumGiven(daily.map((d) => d.mobileMapsImpressions)),
              mobileSearchImpressions: sumGiven(daily.map((d) => d.mobileSearchImpressions)),
              totalImpressions: sumGiven(daily.map((d) => d.totalImpressions)),
              callClicks: sumGiven(daily.map((d) => d.callClicks)),
              websiteClicks: sumGiven(daily.map((d) => d.websiteClicks)),
              directionRequests: sumGiven(daily.map((d) => d.directionRequests)),
              conversations: sumGiven(daily.map((d) => d.conversations)),
            },
            daily,
          };
        }),

      googleBusinessSearchKeywords: (call, { range, limit }) =>
        Effect.gen(function* () {
          const location = gbpLocationOf(call);
          if (location === undefined)
            return yield* Effect.fail<LiveReadError>({ _tag: "LiveAuthOrScope" });
          const from = parseDayParts(range.from);
          const to = parseDayParts(range.to);
          const answer = yield* runGcp(
            call,
            listLocationsSearchkeywordsImpressionsMonthly({
              parent: location,
              "monthlyRange.startMonth.year": from.year,
              "monthlyRange.startMonth.month": from.month,
              "monthlyRange.endMonth.year": to.year,
              "monthlyRange.endMonth.month": to.month,
              pageSize: Math.min(Math.max(1, limit), 100),
            }),
          );

          return (answer.searchKeywordsCounts ?? []).flatMap(
            (entry): ReadonlyArray<GoogleBusinessSearchKeyword> => {
              const keyword = entry.searchKeyword;
              if (keyword === undefined || keyword === "") return [];
              return [
                {
                  keyword,
                  impressions: intOf(entry.insightsValue?.value),
                  threshold: intOf(entry.insightsValue?.threshold),
                },
              ];
            },
          );
        }),
    };
  });
