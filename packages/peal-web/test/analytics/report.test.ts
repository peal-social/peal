import { describe, expect, it } from "@effect/vitest";
import {
  engagementOf,
  rangeEnding,
  shownKeys,
  summaryTimeZone,
  trendOf,
} from "#analytics/report.ts";
import type { AnalyticsSummary } from "#analytics/shapes.ts";

const summaryWith = (quotes: number | null, posts = 1): AnalyticsSummary => ({
  channels: [],
  days: [],
  from: "2026-11-03",
  timeZone: "Europe/Paris",
  to: "2026-11-09",
  topPosts: [],
  totals: {
    impressions: null,
    likes: 4,
    posts,
    quotes,
    replies: 1,
    reposts: 2,
  },
});

describe(rangeEnding, () => {
  it("ends on today, which it counts", () => {
    expect(rangeEnding({ day: 9, month: 11, year: 2026 }, "7", "Europe/Paris")).toStrictEqual({
      from: "2026-11-03",
      timeZone: "Europe/Paris",
      to: "2026-11-09",
    });

    expect(rangeEnding({ day: 1, month: 3, year: 2028 }, "30", "America/New_York")).toStrictEqual({
      // 2028 is a leap year: February has 29 days.
      from: "2028-02-01",
      timeZone: "America/New_York",
      to: "2028-03-01",
    });
  });
});

describe(summaryTimeZone, () => {
  it("takes the reader's zone, or UTC when the browser cannot tell it", () => {
    expect(summaryTimeZone("Europe/Paris")).toBe("Europe/Paris");
    expect(summaryTimeZone("America/Argentina/Buenos_Aires")).toBe(
      "America/Argentina/Buenos_Aires",
    );
    // What engines answer when the system's zone is not one they know.
    expect(summaryTimeZone("Etc/Unknown")).toBe("UTC");
    expect(summaryTimeZone("")).toBe("UTC");
  });
});

describe(shownKeys, () => {
  it("draws quotes only where a platform counts them", () => {
    expect(shownKeys(summaryWith(null))).toStrictEqual(["likes", "reposts", "replies"]);
    expect(shownKeys(summaryWith(0))).toStrictEqual(["likes", "reposts", "replies", "quotes"]);
  });
});

describe(engagementOf, () => {
  it("adds likes, reposts, replies and quotes, not impressions", () => {
    expect(
      engagementOf({
        clicks: null,
        impressions: 900,
        likes: 3,
        quotes: null,
        reach: null,
        replies: 2,
        reposts: 1,
        saves: null,
      }),
    ).toBe(6);
  });
});

describe(trendOf, () => {
  it("is the difference against the period before, and its share of it", () => {
    expect(trendOf(12, 8)).toStrictEqual({ change: 4, share: 0.5 });
    expect(trendOf(6, 8)).toStrictEqual({ change: -2, share: -0.25 });
    expect(trendOf(8, 8)).toStrictEqual({ change: 0, share: 0 });
  });

  it("has no share from nothing, and is unknown when either number is", () => {
    expect(trendOf(5, 0)).toStrictEqual({ change: 5, share: null });
    expect(trendOf(null, 3)).toBeNull();
    expect(trendOf(3, null)).toBeNull();
  });
});
