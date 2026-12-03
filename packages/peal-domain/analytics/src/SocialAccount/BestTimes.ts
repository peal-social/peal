import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type { PostMetrics } from "../Metrics.ts";
import { type TimeZone, zoneOf } from "../TimeZone.ts";

// From packages/peal-server/src/analytics/domain/best-times.ts on main.
// When a social account's posts did best, from the metrics Peal already
// kept: by weekday and hour in a zone, the median of what each post was
// given. It says what happened, never what will: the floors keep a handful
// of posts from reading as a pattern.

/** An hour with fewer posts than this has no figure. */
export const minimumPostsPerHour = 3;

/** A social account with fewer posts than this in the period is not ranked. */
export const minimumPosts = 20;

/** How many hours `best` lists at most. */
export const bestHours = 5;

/** A post younger than this is left out: its metrics are still refreshed every hour and still moving. */
export const settlingHours = 48;

/** The days a reading of best times may cover. */
export const Period = Schema.Literals([30, 90, 180]);
export type Period = typeof Period.Type;

export const Weekday = Schema.Literals([
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
]);
export type Weekday = typeof Weekday.Type;
const weekdays = Weekday.literals;

/** The posts of one weekday and hour, and their median when there are enough. */
export const Hour = Schema.Struct({
  weekday: Weekday,
  hour: Schema.Int,
  posts: Schema.Int,
  /** Null under `minimumPostsPerHour`, or when the period has too few posts to rank. */
  median: Schema.NullOr(Schema.Number),
});
export type Hour = typeof Hour.Type;

/** When a social account's posts did best over a period. */
export const BestTimes = Schema.Struct({
  /** At most `bestHours`, by median then posts; none when not enough. */
  best: Schema.Array(Hour),
  /** Every weekday and hour with a post, by weekday then hour. */
  hours: Schema.Array(Hour),
  /** Whether the period holds `minimumPosts` posts at least. */
  enough: Schema.Boolean,
  /** How many posts were weighed. */
  posts: Schema.Int,
});
export type BestTimes = typeof BestTimes.Type;

/**
 * What a post was given that the reading weighs: its likes, comments and
 * shares, and its quotes where the platform counts them. Impressions,
 * clicks and reach are left out: few platforms give them.
 */
export const scoreOf = (metrics: PostMetrics): number =>
  metrics.likes + metrics.comments + metrics.shares + (metrics.quotes ?? 0);

/** A post of the period: when it went live, and its latest metrics. */
export interface Weighed {
  readonly publishedAt: DateTime.Utc;
  readonly metrics: PostMetrics;
}

const median = (scores: ReadonlyArray<number>): number => {
  const sorted = [...scores].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
};

const indexOf = (weekday: Weekday) => weekdays.indexOf(weekday);

/**
 * The posts folded into the weekday and hour of the zone they went live
 * in: each hour's posts and their median, the floors applied, and the best
 * hours, ties broken by posts, then by weekday and hour so the answer is
 * the same every time. An hour the clocks repeat is one hour; one they
 * skip has no post.
 */
export const bestTimesOf = (posts: ReadonlyArray<Weighed>, timeZone: TimeZone): BestTimes => {
  const zone = zoneOf(timeZone);
  const buckets = new Map<string, { weekday: Weekday; hour: number; scores: Array<number> }>();
  for (const post of posts) {
    const parts = DateTime.toParts(DateTime.setZone(post.publishedAt, zone));
    const weekday = weekdays[parts.weekDay] ?? "sunday";
    const key = `${weekday}:${parts.hour}`;
    const bucket = buckets.get(key) ?? { weekday, hour: parts.hour, scores: [] };
    bucket.scores.push(scoreOf(post.metrics));
    buckets.set(key, bucket);
  }
  const enough = posts.length >= minimumPosts;
  const hours = [...buckets.values()]
    .map(({ weekday, hour, scores }): Hour => ({
      weekday,
      hour,
      posts: scores.length,
      median: enough && scores.length >= minimumPostsPerHour ? median(scores) : null,
    }))
    .sort((a, b) => indexOf(a.weekday) - indexOf(b.weekday) || a.hour - b.hour);
  const best = hours
    .filter((hour) => hour.median !== null)
    .sort(
      (a, b) =>
        (b.median ?? 0) - (a.median ?? 0) ||
        b.posts - a.posts ||
        indexOf(a.weekday) - indexOf(b.weekday) ||
        a.hour - b.hour,
    )
    .slice(0, bestHours);
  return { best, hours, enough, posts: posts.length };
};
