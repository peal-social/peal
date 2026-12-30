import { describe, expect, it } from "bun:test";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { OrganicPostMetricSnapshot, PaidAdDailyMetric } from "../src/Analytics.ts";
import {
  dayRangeProblem,
  emptyOrganicProgress,
  emptyPaidProgress,
  finishOrganicTimeSeries,
  finishPaidTimeSeries,
  readOrganicSnapshots,
  readPaidRows,
  shiftCalendarDay,
} from "../src/AnalyticsTimeSeries.ts";
import { CalendarDay } from "../src/CalendarDay.ts";

const day = (value: string) => CalendarDay.make(value);

const post = (
  { date: snapshotDate, id }: { readonly date: string; readonly id: string },
  counts: Partial<
    Pick<OrganicPostMetricSnapshot, "comments" | "impressions" | "likes" | "shares" | "views">
  >,
  {
    inPeal = false,
    platform = "instagram",
    publishedAt = "2026-11-01T09:00:00.000Z",
  }: {
    readonly inPeal?: boolean;
    readonly platform?: "instagram" | "youtube";
    readonly publishedAt?: string;
  } = {},
): OrganicPostMetricSnapshot =>
  Schema.decodeSync(OrganicPostMetricSnapshot)({
    avgWatchTimeMs: null,
    clicks: null,
    comments: null,
    completionRate: null,
    connectionId: "sa_1",
    granularity: "lifetime",
    impressions: null,
    isFinalized: false,
    likes: null,
    organizationId: "ws_1",
    platform,
    platformPostId: id,
    postId: inPeal ? "post_1" : null,
    profileId: null,
    publishedAt,
    quotes: null,
    reach: null,
    saves: null,
    scope: "organic",
    shares: null,
    snapshotDate,
    syncedAt: `${snapshotDate}T12:00:00.000Z`,
    views: null,
    watchTimeMs: null,
    ...counts,
  });

const seriesOf = (snapshots: readonly OrganicPostMetricSnapshot[], from = "2026-12-10") =>
  finishOrganicTimeSeries(readOrganicSnapshots(emptyOrganicProgress, { from, snapshots }));

describe("the daily gains of organic posts", () => {
  it("are the difference with the numbers before, not the totals", () => {
    const { points } = seriesOf([
      post({ date: "2026-12-09", id: "a" }, { impressions: 900 }),
      post({ date: "2026-12-10", id: "a" }, { impressions: 1000 }),
      post({ date: "2026-12-12", id: "a" }, { impressions: 1250 }),
    ]);

    // The 9th only says where the first day starts, and nothing was read on the 11th.
    expect(points.map(({ date, impressions }) => [date, impressions])).toEqual([
      ["2026-12-10", 100],
      ["2026-12-12", 250],
    ]);
  });

  it("add up the posts of a day, across pages, and keep Peal's apart from the others", () => {
    const first = readOrganicSnapshots(emptyOrganicProgress, {
      from: "2026-12-10",
      snapshots: [
        post({ date: "2026-12-09", id: "a" }, { likes: 1 }),
        post({ date: "2026-12-09", id: "b" }, { likes: 10 }),
        post({ date: "2026-12-09", id: "mine" }, { likes: 100 }, { inPeal: true }),
        post({ date: "2026-12-10", id: "a" }, { likes: 3 }),
      ],
    });
    const { points } = finishOrganicTimeSeries(
      readOrganicSnapshots(first, {
        from: "2026-12-10",
        snapshots: [
          post({ date: "2026-12-10", id: "b" }, { likes: 15 }),
          post({ date: "2026-12-10", id: "mine" }, { likes: 130 }, { inPeal: true }),
        ],
      }),
    );

    expect(
      points
        .toSorted((left, right) => left.origin.localeCompare(right.origin))
        .map(({ likes, origin }) => [origin, likes]),
    ).toEqual([
      ["native", 7],
      ["peal", 30],
    ]);
  });

  it("say null, never 0, for a number nobody reported or with nothing to compare to", () => {
    const { points } = seriesOf([
      post({ date: "2026-12-10", id: "old" }, { likes: 500 }),
      post({ date: "2026-12-11", id: "old" }, { comments: 4, likes: 500 }),
    ]);

    expect(points).toMatchObject([
      { date: "2026-12-10", engagements: null, impressions: null, likes: null },
      { comments: null, date: "2026-12-11", engagements: 0, impressions: null, likes: 0 },
    ]);
  });

  it("count a new post from zero", () => {
    const { points } = seriesOf([
      post(
        { date: "2026-12-10", id: "new" },
        { views: 40 },
        { publishedAt: "2026-12-09T23:50:00.000Z" },
      ),
    ]);

    expect(points[0]?.views).toBe(40);
  });

  it("never go below zero, and pick up where the last known number was", () => {
    const { points } = seriesOf([
      post({ date: "2026-12-09", id: "a" }, { likes: 50 }),
      post({ date: "2026-12-10", id: "a" }, { likes: 45 }),
      post({ date: "2026-12-11", id: "a" }, { likes: null }),
      post({ date: "2026-12-12", id: "a" }, { likes: 60 }),
    ]);

    expect(points.map(({ likes }) => likes)).toEqual([0, null, 15]);
  });

  it("keep YouTube out of the numbers of other networks", () => {
    const { points, youtubePoints } = seriesOf([
      post({ date: "2026-12-09", id: "ig" }, { views: 0 }),
      post({ date: "2026-12-09", id: "yt" }, { views: 0 }, { platform: "youtube" }),
      post({ date: "2026-12-10", id: "ig" }, { views: 5 }),
      post({ date: "2026-12-10", id: "yt" }, { views: 9000 }, { platform: "youtube" }),
    ]);

    expect(points.map(({ views }) => views)).toEqual([5]);
    expect(youtubePoints.map(({ views }) => views)).toEqual([9000]);
  });
});

const adRow = (
  date: string,
  {
    campaignId = "cmp_1",
    currency,
    network = "meta",
    spend,
  }: {
    readonly campaignId?: string;
    readonly currency: string;
    readonly network?: string;
    readonly spend: number;
  },
): PaidAdDailyMetric =>
  Schema.decodeUnknownSync(PaidAdDailyMetric)({
    adAccountId: "ad_1",
    adId: null,
    adSetId: null,
    attributionWindow: "7d_click",
    campaignId,
    clicks: 2,
    conversionAction: "purchase",
    conversionValueMinorUnits: null,
    conversions: 1.5,
    cpcMinorUnits: null,
    cpmMinorUnits: null,
    ctr: null,
    currency,
    day: date,
    impressions: 10,
    isFinalized: true,
    linkedPostId: null,
    nativeBoostPostRef: null,
    network,
    organizationId: "ws_1",
    profileId: null,
    reach: null,
    roas: null,
    scope: "paid",
    spendMinorUnits: spend,
    syncedAt: `${date}T12:00:00.000Z`,
  });

describe("daily ad results", () => {
  it("never add up two currencies", () => {
    const { spendByCurrency } = finishPaidTimeSeries(
      readPaidRows(
        readPaidRows(emptyPaidProgress, [adRow("2026-12-10", { currency: "USD", spend: 100 })]),
        [
          adRow("2026-12-10", { campaignId: "cmp_2", currency: "USD", spend: 40 }),
          adRow("2026-12-10", { currency: "EUR", spend: 7 }),
          adRow("2026-12-09", { currency: "USD", network: "google", spend: 5 }),
        ],
      ),
    );

    expect(
      spendByCurrency.map(({ currency, points }) => [
        currency,
        points.map(({ date, network, spendMinorUnits }) => [date, network, spendMinorUnits]),
      ]),
    ).toEqual([
      ["EUR", [["2026-12-10", "meta", 7]]],
      [
        "USD",
        [
          ["2026-12-09", "google", 5],
          ["2026-12-10", "meta", 140],
        ],
      ],
    ]);
    expect(spendByCurrency[1]?.points[1]).toMatchObject({
      clicks: 4,
      conversionValueMinorUnits: null,
      conversions: 3,
    });
  });
});

describe("a period of days", () => {
  it("stops at the ends of the calendar instead of failing there", () => {
    expect(shiftCalendarDay(day("1970-01-01"), -1)).toBe(day("1970-01-01"));
    expect(shiftCalendarDay(day("9999-12-31"), 89)).toBe(day("9999-12-31"));
    expect(shiftCalendarDay(day("2027-01-01"), -1)).toBe(day("2026-12-31"));
  });

  it("can hold 90 days and no more, in the right order", () => {
    const from = day("2026-10-01");

    expect(
      Option.isNone(dayRangeProblem({ from, maxDays: 90, to: shiftCalendarDay(from, 89) })),
    ).toBe(true);
    expect(
      Option.isSome(dayRangeProblem({ from, maxDays: 90, to: shiftCalendarDay(from, 90) })),
    ).toBe(true);
    expect(Option.isSome(dayRangeProblem({ from, to: day("2026-09-30") }))).toBe(true);
    expect(Option.isNone(dayRangeProblem({ to: day("2026-09-30") }))).toBe(true);
  });
});
