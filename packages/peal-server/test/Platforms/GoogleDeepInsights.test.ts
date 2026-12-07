import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { googleDeepInsights } from "../../src/Platforms/Google/GoogleDeepInsights.ts";
import { PlatformHttp, type PlatformAnswer } from "../../src/Platforms/PlatformHttp.ts";
import { socialAccountId } from "./support.ts";

const okJson = (body: unknown): PlatformAnswer => ({
  status: 200,
  headers: { "content-type": "application/json" },
  body: new TextEncoder().encode(JSON.stringify(body)),
});

const googleHttpStub = Layer.succeed(PlatformHttp, {
  send: (request) => {
    const { pathname, searchParams } = request.url;
    const dimensions = searchParams.get("dimensions") ?? "";

    // YouTube Analytics v2 reports
    if (pathname.includes("/v2/reports")) {
      if (dimensions === "day") {
        return Effect.succeed(
          okJson({
            columnHeaders: [
              { name: "day" },
              { name: "views" },
              { name: "estimatedMinutesWatched" },
              { name: "likes" },
              { name: "comments" },
              { name: "shares" },
              { name: "subscribersGained" },
              { name: "subscribersLost" },
            ],
            rows: [
              ["2026-11-01", 1200, 4500, 90, 12, 8, 15, 2],
              ["2026-11-02", 1500, 5200, 110, 18, 10, 20, 3],
            ],
          }),
        );
      }
      if (dimensions === "elapsedVideoTimeRatio") {
        return Effect.succeed(
          okJson({
            columnHeaders: [
              { name: "elapsedVideoTimeRatio" },
              { name: "audienceWatchRatio" },
              { name: "relativeRetentionPerformance" },
            ],
            rows: [
              [0.01, 1.0, 0.72],
              [0.5, 0.64, 0.58],
              [1.0, 0.38, 0.51],
            ],
          }),
        );
      }
      if (dimensions === "ageGroup,gender") {
        return Effect.succeed(
          okJson({
            columnHeaders: [{ name: "ageGroup" }, { name: "gender" }, { name: "viewerPercentage" }],
            rows: [
              ["age25-34", "male", 42.5],
              ["age25-34", "female", 31.2],
            ],
          }),
        );
      }
      if (dimensions === "country") {
        return Effect.succeed(
          okJson({
            columnHeaders: [
              { name: "country" },
              { name: "views" },
              { name: "estimatedMinutesWatched" },
            ],
            rows: [
              ["US", 1800, 6200],
              ["FR", 900, 3500],
            ],
          }),
        );
      }
      return Effect.succeed(
        okJson({
          columnHeaders: [
            { name: "views" },
            { name: "estimatedMinutesWatched" },
            { name: "averageViewDuration" },
            { name: "averageViewPercentage" },
            { name: "likes" },
            { name: "dislikes" },
            { name: "comments" },
            { name: "shares" },
            { name: "subscribersGained" },
            { name: "subscribersLost" },
          ],
          rows: [[2700, 9700, 215.5, 54.2, 200, 4, 30, 18, 35, 5]],
        }),
      );
    }

    // Google Business Profile Performance API
    if (pathname.includes("fetchMultiDailyMetricsTimeSeries")) {
      return Effect.succeed(
        okJson({
          multiDailyMetricTimeSeries: [
            {
              dailyMetricTimeSeries: [
                {
                  dailyMetric: "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH",
                  timeSeries: {
                    datedValues: [{ date: { year: 2026, month: 11, day: 1 }, value: "300" }],
                  },
                },
                {
                  dailyMetric: "BUSINESS_IMPRESSIONS_MOBILE_MAPS",
                  timeSeries: {
                    datedValues: [{ date: { year: 2026, month: 11, day: 1 }, value: "450" }],
                  },
                },
                {
                  dailyMetric: "WEBSITE_CLICKS",
                  timeSeries: {
                    datedValues: [{ date: { year: 2026, month: 11, day: 1 }, value: "42" }],
                  },
                },
                {
                  dailyMetric: "BUSINESS_DIRECTION_REQUESTS",
                  timeSeries: {
                    datedValues: [{ date: { year: 2026, month: 11, day: 1 }, value: "19" }],
                  },
                },
              ],
            },
          ],
        }),
      );
    }

    if (pathname.includes("searchkeywords/impressions/monthly")) {
      return Effect.succeed(
        okJson({
          searchKeywordsCounts: [
            { searchKeyword: "specialty coffee", insightsValue: { value: "180" } },
            { searchKeyword: "espresso bar", insightsValue: { threshold: "15" } },
          ],
        }),
      );
    }

    return Effect.succeed(okJson({}));
  },
});

const range = {
  from: CalendarDay.make("2026-11-01"),
  to: CalendarDay.make("2026-11-10"),
};

describe("Google deep insights & demographics (YouTube & Google Business Profile)", () => {
  it.effect(
    "decodes all 6 YouTube and Google Business Profile operations preserving null vs 0",
    () =>
      Effect.gen(function* () {
        const reader = yield* googleDeepInsights.pipe(Effect.provide(googleHttpStub));
        const ytCall = {
          socialAccountId,
          secret: {
            accessToken: "synthetic-yt-tok",
            refreshToken: null,
            account: { id: "UC_123", server: null },
          },
          scopes: [],
        };
        const gbpCall = {
          socialAccountId,
          secret: {
            accessToken: "synthetic-gbp-tok",
            refreshToken: null,
            account: { id: "accounts/123/locations/456", server: null },
          },
          scopes: [],
        };

        const ch = yield* reader.youtubeChannelInsights(ytCall, range);
        assert.strictEqual(ch.views, 2700);
        assert.strictEqual(ch.estimatedMinutesWatched, 9700);
        assert.strictEqual(ch.netSubscribers, 30);

        const daily = yield* reader.youtubeDailyViews(ytCall, range);
        assert.strictEqual(daily.length, 2);
        assert.strictEqual(daily[0]?.views, 1200);

        const retention = yield* reader.youtubeVideoRetention(ytCall, {
          videoId: "vid_1",
          range,
        });
        assert.strictEqual(retention.length, 3);
        assert.strictEqual(retention[1]?.audienceWatchRatio, 0.64);

        const demo = yield* reader.youtubeDemographics(ytCall, range);
        assert.strictEqual(demo.ageGender[0]?.ageGroup, "age25-34");
        assert.strictEqual(demo.countries[0]?.code, "US");

        const perf = yield* reader.googleBusinessPerformance(gbpCall, range);
        assert.strictEqual(perf.summary.totalImpressions, 750);
        assert.strictEqual(perf.summary.websiteClicks, 42);
        assert.strictEqual(perf.summary.directionRequests, 19);
        assert.isNull(perf.summary.callClicks);

        const keywords = yield* reader.googleBusinessSearchKeywords(gbpCall, { range, limit: 25 });
        assert.strictEqual(keywords.length, 2);
        assert.deepStrictEqual(keywords[0], {
          keyword: "specialty coffee",
          impressions: 180,
          threshold: null,
        });
        assert.deepStrictEqual(keywords[1], {
          keyword: "espresso bar",
          impressions: null,
          threshold: 15,
        });
      }),
  );
});
