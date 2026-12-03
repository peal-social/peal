import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CalendarDay, calendarDayOf, instantOf } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import type { PostMetrics } from "../Metrics.ts";
import { readAnalytics } from "../Permissions.ts";
import { PostLedger } from "../Post/PostLedger.projection.ts";
import { checkRange, InvalidRange, maxRangeDays, type Range } from "../Range.ts";
import { type Cursor, maxPage, type PostPage, type Snapshot, Snapshots } from "../Snapshots.ts";

/**
 * What the posts of a range gained on one of its days: the likes,
 * comments, shares and quotes counted by the day's end beyond what was
 * counted before it. A count a platform took back (an unlike) is a
 * negative gain.
 */
export const EngagementDay = Schema.Struct({
  day: CalendarDay,
  likes: Schema.Int,
  comments: Schema.Int,
  shares: Schema.Int,
  quotes: Schema.Int,
});
export type EngagementDay = typeof EngagementDay.Type;

const dayMillis = 24 * 60 * 60_000;

/** The day `by` days after `day` (before, when negative). */
const shifted = (day: CalendarDay, by: number): CalendarDay =>
  CalendarDay.make(
    new Date(DateTime.toEpochMillis(instantOf(day)) + by * dayMillis).toISOString().slice(0, 10),
  );

/** Every day of the range, oldest first. */
export const daysOf = (range: Range): ReadonlyArray<CalendarDay> => {
  const days: Array<CalendarDay> = [];
  for (let day = range.from; day <= range.to; day = shifted(day, 1)) days.push(day);
  return days;
};

type Counted = Pick<PostMetrics, "likes" | "comments" | "shares" | "quotes">;
const zero: Counted = { likes: 0, comments: 0, shares: 0, quotes: 0 };

/** The last snapshot taken by the end of `day`, if any; snapshots oldest first. */
const lastBy = (series: ReadonlyArray<Snapshot>, day: string): Counted =>
  series.findLast((snapshot) => calendarDayOf(snapshot.at) <= day)?.metrics ?? zero;

/**
 * What the posts gained on each day of the range: for each post, the
 * counts of its last snapshot by the day's end, less those by the end of
 * the day before (nothing before its first).
 */
export const gainsOf = (
  range: Range,
  posts: ReadonlyArray<ReadonlyArray<Snapshot>>,
): ReadonlyArray<EngagementDay> =>
  daysOf(range).map((day) => {
    const before = shifted(day, -1);
    const sum = { likes: 0, comments: 0, shares: 0, quotes: 0 };
    for (const series of posts) {
      const now = lastBy(series, day);
      const then = lastBy(series, before);
      sum.likes += now.likes - then.likes;
      sum.comments += now.comments - then.comments;
      sum.shares += now.shares - then.shares;
      sum.quotes += (now.quotes ?? 0) - (then.quotes ?? 0);
    }
    return { day, ...sum };
  });

/** What the posts a workspace published over a range gained on each of its days. */
export class Engagement extends Domain.Query(
  "Engagement",
  {
    input: { from: CalendarDay, to: CalendarDay },
    success: Schema.Struct({ days: Schema.Array(EngagementDay) }),
    waitsFor: [PostLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidRange],
  },
  {
    description: `What the posts the caller's workspace published from \`from\` to \`to\` (UTC days, both included, at most ${maxRangeDays}) gained on each of those days: the likes, comments, shares and quotes counted by the day's end beyond the day before. Every day of the range is listed, zero where nothing was gained. Needs analytics:read.`,
  },
) {}

/** A member with analytics:read reads their own workspace's days, and no other's. */
export const EngagementLive = Engagement.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;
    return Effect.fn(function* (range) {
      const actor = yield* memberWith(readAnalytics);
      const invalid = checkRange(range);
      if (invalid !== undefined) return yield* invalid;
      const series: Array<ReadonlyArray<Snapshot>> = [];
      let after: Cursor | null = null;
      do {
        const page: PostPage = yield* snapshots.published(
          actor.workspaceId,
          { socialAccountId: null, range },
          { after, take: maxPage },
        );
        for (const post of page.posts) {
          const history = yield* snapshots.post(actor.workspaceId, post.targetId);
          if (Option.isSome(history)) series.push(history.value.snapshots);
        }
        after = page.cursor;
      } while (after !== null);
      return { days: gainsOf(range, series) };
    });
  }),
);
