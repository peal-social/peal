import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AdNetwork, Iso4217Currency } from "./Ads.ts";
import type { OrganicPostMetricSnapshot, PaidAdDailyMetric } from "./Analytics.ts";
import { AnalyticsScope } from "./Analytics.ts";
import { CalendarDay, calendarDayOf, instantOf } from "./CalendarDay.ts";

/** Longest period one request can ask for, in days. Peal keeps no daily numbers past it. */
export const maxTimeSeriesDays = 90;

const NonNegInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const NullableNonNegInt = Schema.NullOr(NonNegInt);

const OrganicOrigin = Schema.Literals(["peal", "native"]).annotate({
  description:
    "Whether the posts went out through Peal (`peal`) or were made elsewhere (`native`).",
});

export const OrganicDailyPoint = Schema.Struct({
  clicks: NullableNonNegInt,
  comments: NullableNonNegInt,
  date: Schema.NonEmptyString,
  engagements: NullableNonNegInt.annotate({
    description: "Likes, comments and shares together. `null` when none of the three is known.",
  }),
  impressions: NullableNonNegInt,
  likes: NullableNonNegInt,
  origin: OrganicOrigin,
  saves: NullableNonNegInt,
  shares: NullableNonNegInt,
  views: NullableNonNegInt,
}).annotate({
  description:
    "What posts of one origin gained on one day since the numbers Peal read before. A metric no network reported, or with no earlier number to compare to, is `null`.",
  identifier: "OrganicDailyPoint",
});
export type OrganicDailyPoint = typeof OrganicDailyPoint.Type;

export const OrganicTimeSeries = Schema.Struct({
  points: Schema.Array(OrganicDailyPoint).annotate({
    description: "Every network but YouTube. A day Peal read nothing on is left out.",
  }),
  youtubePoints: Schema.Array(OrganicDailyPoint).annotate({
    description: "YouTube alone. Its numbers are never added to those of other networks.",
  }),
}).annotate({
  description: "Daily gains of organic posts, with YouTube kept apart.",
  identifier: "OrganicTimeSeries",
});
export type OrganicTimeSeries = typeof OrganicTimeSeries.Type;

export const PaidDailyPoint = Schema.Struct({
  clicks: NonNegInt,
  conversions: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  conversionValueMinorUnits: NullableNonNegInt,
  date: Schema.NonEmptyString,
  impressions: NonNegInt,
  network: AdNetwork,
  spendMinorUnits: NonNegInt,
}).annotate({
  description: "Ad results of one network on one day.",
  identifier: "PaidDailyPoint",
});
export type PaidDailyPoint = typeof PaidDailyPoint.Type;

export const PaidCurrencySeries = Schema.Struct({
  currency: Iso4217Currency,
  points: Schema.Array(PaidDailyPoint),
}).annotate({
  description: "Daily ad results of the ad accounts that spend in one currency.",
  identifier: "PaidCurrencySeries",
});
export type PaidCurrencySeries = typeof PaidCurrencySeries.Type;

export const PaidTimeSeries = Schema.Struct({
  spendByCurrency: Schema.Array(PaidCurrencySeries).annotate({
    description: "One series per currency. Amounts in different currencies are never added up.",
  }),
}).annotate({
  description: "Daily ad results, one series per currency.",
  identifier: "PaidTimeSeries",
});
export type PaidTimeSeries = typeof PaidTimeSeries.Type;

export const AnalyticsTimeSeries = Schema.Struct({
  from: CalendarDay,
  organic: Schema.NullOr(OrganicTimeSeries).annotate({
    description: "Set when `scope` is `organic`.",
  }),
  paid: Schema.NullOr(PaidTimeSeries).annotate({ description: "Set when `scope` is `paid`." }),
  scope: AnalyticsScope,
  strictSeparationInvariant: Schema.Literal("organic_and_paid_never_blended"),
  to: CalendarDay,
}).annotate({
  description: "Daily results between two days, for organic posts or for ads.",
  identifier: "AnalyticsTimeSeries",
});
export type AnalyticsTimeSeries = typeof AnalyticsTimeSeries.Type;

const firstInstant = instantOf(CalendarDay.make("1970-01-01"));
const lastInstant = instantOf(CalendarDay.make("9999-12-31"));

/** The day `days` after another one, or before it when negative. Stops at the ends of the calendar. */
export const shiftCalendarDay = (day: CalendarDay, days: number): CalendarDay =>
  calendarDayOf(
    DateTime.clamp(DateTime.add(instantOf(day), { days }), {
      maximum: lastInstant,
      minimum: firstInstant,
    }),
  );

/** What is wrong with a period of days, or none when it can be read. Either end may be left open. */
export const dayRangeProblem = ({
  from,
  maxDays,
  to,
}: {
  readonly from?: CalendarDay | undefined;
  readonly maxDays?: number;
  readonly to?: CalendarDay | undefined;
}): Option.Option<string> => {
  if (from === undefined || to === undefined) {
    return Option.none();
  }

  if (from > to) {
    return Option.some("`from` can't be after `to`.");
  }

  return maxDays !== undefined && shiftCalendarDay(from, maxDays - 1) < to
    ? Option.some(`The period can't be longer than ${String(maxDays)} days.`)
    : Option.none();
};

type OrganicMetric = "clicks" | "comments" | "impressions" | "likes" | "saves" | "shares" | "views";
type OrganicCounts = Readonly<Record<OrganicMetric, number | null>>;

/** Adds up the known numbers. `null` when there is none, which is not the same as `0`. */
export const sumKnown = (values: readonly (number | null | undefined)[]): number | null =>
  values.reduce<number | null>(
    (sum, value) => (value === null || value === undefined ? sum : (sum ?? 0) + value),
    null,
  );

const mapCounts = (count: (metric: OrganicMetric) => number | null): OrganicCounts => ({
  clicks: count("clicks"),
  comments: count("comments"),
  impressions: count("impressions"),
  likes: count("likes"),
  saves: count("saves"),
  shares: count("shares"),
  views: count("views"),
});

/** A post Peal has just met counts from 0 only if it is new. An older one has no known start. */
const isNewPost = (snapshot: OrganicPostMetricSnapshot): boolean =>
  snapshot.publishedAt !== undefined &&
  calendarDayOf(DateTime.add(snapshot.publishedAt, { days: 1 })) >= snapshot.snapshotDate;

/** What a post gained since its previous numbers. A network that corrects a count down gains 0. */
const gainOf = (
  snapshot: OrganicPostMetricSnapshot,
  previous: OrganicCounts | undefined,
): OrganicCounts => {
  const startsAtZero = previous === undefined && isNewPost(snapshot);

  return mapCounts((metric) => {
    const now = snapshot[metric];
    const before = startsAtZero ? 0 : (previous?.[metric] ?? null);

    return now === null || before === null ? null : Math.max(0, now - before);
  });
};

interface OrganicDay {
  readonly counts: OrganicCounts;
  readonly date: string;
  readonly origin: OrganicDailyPoint["origin"];
  readonly youtube: boolean;
}

/** What has been read so far. Holds the last numbers of each post, not every snapshot. */
export interface OrganicTimeSeriesProgress {
  readonly days: ReadonlyMap<string, OrganicDay>;
  readonly latest: ReadonlyMap<string, OrganicCounts>;
}

export const emptyOrganicProgress: OrganicTimeSeriesProgress = {
  days: new Map(),
  latest: new Map(),
};

/**
 * Reads more snapshots into a series. They must come oldest day first, across calls too: a post's
 * stored numbers are its totals so far, so a day's gain is the difference with the ones before.
 * Snapshots older than `from` only say where the first day starts.
 */
export const readOrganicSnapshots = (
  progress: OrganicTimeSeriesProgress,
  {
    from,
    snapshots,
  }: { readonly from: string; readonly snapshots: readonly OrganicPostMetricSnapshot[] },
): OrganicTimeSeriesProgress => {
  const days = new Map(progress.days);
  const latest = new Map(progress.latest);

  for (const snapshot of snapshots) {
    const postKey = `${snapshot.connectionId}:${snapshot.platformPostId}`;
    const previous = latest.get(postKey);
    // A number the network left out this time keeps its last value, so the next gain stays right.
    latest.set(
      postKey,
      mapCounts((metric) => snapshot[metric] ?? previous?.[metric] ?? null),
    );
    if (snapshot.snapshotDate < from) {
      continue;
    }

    const gain = gainOf(snapshot, previous);
    const origin = snapshot.postId === null ? "native" : "peal";
    const youtube = snapshot.platform === "youtube";
    const dayKey = `${snapshot.snapshotDate}:${origin}:${String(youtube)}`;
    const soFar = days.get(dayKey)?.counts;
    days.set(dayKey, {
      counts: mapCounts((metric) => sumKnown([soFar?.[metric], gain[metric]])),
      date: snapshot.snapshotDate,
      origin,
      youtube,
    });
  }

  return { days, latest };
};

const byDate = (left: { readonly date: string }, right: { readonly date: string }): number =>
  left.date.localeCompare(right.date);

const toOrganicPoint = ({ counts, date, origin }: OrganicDay): OrganicDailyPoint => ({
  ...counts,
  date,
  engagements: sumKnown([counts.likes, counts.comments, counts.shares]),
  origin,
});

export const finishOrganicTimeSeries = (progress: OrganicTimeSeriesProgress): OrganicTimeSeries => {
  const days = Array.from(progress.days.values()).toSorted(byDate);

  return {
    points: days.filter(({ youtube }) => !youtube).map(toOrganicPoint),
    youtubePoints: days.filter(({ youtube }) => youtube).map(toOrganicPoint),
  };
};

const emptyPaidPoint = ({ day, network }: PaidAdDailyMetric): PaidDailyPoint => ({
  clicks: 0,
  conversions: 0,
  conversionValueMinorUnits: null,
  date: day,
  impressions: 0,
  network,
  spendMinorUnits: 0,
});

const addPaidResults = (soFar: PaidDailyPoint, row: PaidAdDailyMetric): PaidDailyPoint => ({
  ...soFar,
  clicks: soFar.clicks + row.clicks,
  conversions: soFar.conversions + row.conversions,
  conversionValueMinorUnits: sumKnown([
    soFar.conversionValueMinorUnits,
    row.conversionValueMinorUnits,
  ]),
  impressions: soFar.impressions + row.impressions,
  spendMinorUnits: soFar.spendMinorUnits + row.spendMinorUnits,
});

/** Ad results read so far, by currency and then by day and network. */
export type PaidTimeSeriesProgress = ReadonlyMap<string, ReadonlyMap<string, PaidDailyPoint>>;

export const emptyPaidProgress: PaidTimeSeriesProgress = new Map();

/** Reads more daily ad results into a series. Two currencies never meet in one number. */
export const readPaidRows = (
  progress: PaidTimeSeriesProgress,
  rows: readonly PaidAdDailyMetric[],
): PaidTimeSeriesProgress => {
  const byCurrency = new Map(
    Array.from(progress, ([currency, points]) => [currency, new Map(points)] as const),
  );

  for (const row of rows) {
    const points = byCurrency.get(row.currency) ?? new Map<string, PaidDailyPoint>();
    const key = `${row.day}:${row.network}`;
    points.set(key, addPaidResults(points.get(key) ?? emptyPaidPoint(row), row));
    byCurrency.set(row.currency, points);
  }

  return byCurrency;
};

export const finishPaidTimeSeries = (progress: PaidTimeSeriesProgress): PaidTimeSeries => ({
  spendByCurrency: Array.from(progress, ([currency, points]) => ({
    currency,
    points: Array.from(points.values()).toSorted(
      (left, right) => byDate(left, right) || left.network.localeCompare(right.network),
    ),
  })).toSorted((left, right) => left.currency.localeCompare(right.currency)),
});
