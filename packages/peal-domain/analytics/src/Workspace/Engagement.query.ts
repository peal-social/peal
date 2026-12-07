import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CalendarDay, calendarDayOf, shiftCalendarDay } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import type { PostMetrics } from "../Metrics.ts";
import { PostLedger } from "../Post/PostLedger.projection.ts";
import { calendarDaysIn, InvalidRange, maxRangeDays, type Range } from "../Range.ts";
import type { Snapshot } from "../Snapshots.ts";
import { workspaceRangeHandler } from "./RangeQuery.ts";

/**
 * What the posts of a range gained on one of its days: the likes,
 * comments, shares and quotes counted by the day's end beyond what was
 * counted before it. A count a platform took back (an unlike) is a
 * negative gain.
 */
const EngagementDay = Schema.Struct({
  day: CalendarDay,
  likes: Schema.Int,
  comments: Schema.Int,
  shares: Schema.Int,
  quotes: Schema.Int,
});
export type EngagementDay = typeof EngagementDay.Type;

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
  calendarDaysIn(range).map((day) => {
    const before = shiftCalendarDay(day, -1);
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
  workspaceRangeHandler(
    Effect.fn(function* (snapshots, workspaceId, range) {
      const timelines = yield* snapshots.postTimelines(workspaceId, {
        socialAccountId: null,
        platform: null,
        source: null,
        range,
      });
      return {
        days: gainsOf(
          range,
          timelines.map((post) => post.snapshots),
        ),
      };
    }),
  ),
);
