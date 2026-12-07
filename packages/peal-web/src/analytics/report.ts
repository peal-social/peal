import { DateTime, Effect, Option, Schema } from "effect";
import { addDays, dateKey, wallClockOf, zoneOf } from "#posts/zoned-time.ts";
import type { CalendarDate } from "#posts/zoned-time.ts";
import type { AnalyticsSummary, CalendarDay, MetricsSnapshot, PostMetrics } from "./shapes.ts";

/** The days a range covers, as days run in `timeZone`. */
export interface SummaryRange {
  readonly from: CalendarDay;
  readonly timeZone: string;
  readonly to: CalendarDay;
}

/** The ranges the page offers: the last 7, 30 or 90 days, today included. */
export const RangeSchema = Schema.Literals(["7", "30", "90"]);

export type Range = typeof RangeSchema.Type;

export const ranges: readonly Range[] = RangeSchema.literals;

export const defaultRange: Range = "30";

// A zone the engine knows, as a summary's days can run in.
const decodeZone = Schema.decodeUnknownOption(
  Schema.String.check(
    Schema.makeFilter((zone) => Option.isSome(zoneOf(zone)), {
      expected: "a time zone",
    }),
  ),
);

/**
 * The zone a summary's days run in: the browser's, or UTC when it names
 * one that is not a zone, which the server would refuse. Engines answer
 * "Etc/Unknown", or nothing at all, when they cannot tell.
 */
export const summaryTimeZone = (browserZone: string): string =>
  decodeZone(browserZone).pipe(Option.getOrElse(() => "UTC"));

const calendarDateIn = (now: DateTime.Utc, timeZone: string): CalendarDate =>
  Option.match(wallClockOf(now, timeZone), {
    onNone: () => {
      const { day, month, year } = DateTime.toPartsUtc(now);

      return { day, month, year };
    },
    onSome: ({ date }) => date,
  });

/** The day it is in the zone now, resolved through Effect's `Clock` / `DateTime.now`. */
export const todayInEffect = (timeZone: string): Effect.Effect<CalendarDate> =>
  DateTime.now.pipe(Effect.map((now) => calendarDateIn(now, timeZone)));

/** The day it is in the zone now, or in UTC for a zone that is not one. */
export const todayIn = (timeZone: string): CalendarDate =>
  calendarDateIn(DateTime.nowUnsafe(), timeZone);

/** The `days` days ending on `today`, as the server takes them. */
export const rangeEnding = (today: CalendarDate, range: Range, timeZone: string): SummaryRange => ({
  from: dateKey(addDays(today, 1 - Number(range))),
  timeZone,
  to: dateKey(today),
});

/** A calendar day as midnight UTC (`DateTime.Utc`). */
export const dayUtc = (day: CalendarDay): DateTime.Utc => {
  const [year = 1970, month = 1, date = 1] = day.split("-").map(Number);

  return DateTime.makeUnsafe({ day: date, month, year });
};

/** A calendar day, at midnight UTC: format it with `timeZone: "UTC"`. */
export const dayDate = (day: CalendarDay): Date => DateTime.toDateUtc(dayUtc(day));

/** The counts a chart draws, in the order it stacks them. */
export const engagementKeys = ["likes", "reposts", "replies", "quotes"] as const;

export type EngagementKey = (typeof engagementKeys)[number];

/**
 * Whether quotes are worth a series: some post of the range was on a
 * platform that counts them.
 */
export const countsQuotes = (summary: AnalyticsSummary): boolean => summary.totals.quotes !== null;

/** The series a summary's chart shows. */
export const shownKeys = (summary: AnalyticsSummary): readonly EngagementKey[] =>
  engagementKeys.filter((key) => key !== "quotes" || countsQuotes(summary));

/** Whether anything at all was read over the range. */
export const isEmpty = (summary: AnalyticsSummary): boolean => summary.totals.posts === 0;

/** Likes, reposts, replies and quotes: what people did with a post. */
export const engagementOf = (metrics: PostMetrics): number =>
  metrics.likes + metrics.reposts + metrics.replies + (metrics.quotes ?? 0);

/** A post's readings as a chart draws them: one row per reading. */
export interface ReadingRow {
  readonly at: number;
  readonly likes: number;
  readonly quotes: number;
  readonly replies: number;
  readonly reposts: number;
}

export const readingRows = (snapshots: readonly MetricsSnapshot[]): readonly ReadingRow[] =>
  snapshots.map(({ collectedAt, metrics }) => ({
    at: DateTime.toEpochMillis(collectedAt),
    likes: metrics.likes,
    quotes: metrics.quotes ?? 0,
    replies: metrics.replies,
    reposts: metrics.reposts,
  }));

/** How many days a range covers, both ends included. */
export const daysBetween = (from: CalendarDay, to: CalendarDay): number =>
  Math.round(
    (DateTime.toEpochMillis(dayUtc(to)) - DateTime.toEpochMillis(dayUtc(from))) / 86_400_000,
  ) + 1;

/** A number against the period before: the difference, and its share. */
export interface Trend {
  readonly change: number;
  /** The difference as a share of the number before; null from nothing. */
  readonly share: number | null;
}

/**
 * How a number moved against the period before. Null when either is
 * unknown: a number a platform does not give has no trend.
 */
export const trendOf = (now: number | null, before: number | null): Trend | null =>
  now === null || before === null
    ? null
    : {
        change: now - before,
        share: before === 0 ? null : (now - before) / before,
      };
