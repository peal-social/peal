import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { readAnalytics } from "../Permissions.ts";
import { PostLedger } from "../Post/PostLedger.projection.ts";
import { type Cursor, maxPage, type PostRow, Snapshots } from "../Snapshots.ts";
import { TimeZone } from "../TimeZone.ts";
import {
  BestTimes as Times,
  bestTimesOf,
  Period,
  settlingHours,
  type Weighed,
} from "./BestTimes.ts";
import { SocialAccountLedger } from "./SocialAccountLedger.projection.ts";
import { SocialAccountNotFound } from "./SocialAccountSnapshots.query.ts";

const hour = 60 * 60_000;
const day = 24 * hour;

/** When one social account's posts did best over the last `days`, by weekday and hour in a zone. */
export class BestTimes extends Domain.Query(
  "BestTimes",
  {
    input: { socialAccountId: SocialAccountId, days: Period, timeZone: TimeZone },
    success: Times,
    waitsFor: [PostLedger, SocialAccountLedger],
    middleware: [Session],
    rejects: [MissingPermission, SocialAccountNotFound],
  },
  {
    description:
      "When a social account's posts did best over the last 30, 90 or 180 days: for each weekday and hour (in the time zone given) the posts it published then and the median of their likes, comments, shares and quotes, and the five best hours. Posts younger than 48 hours are left out; an hour with fewer than 3 posts has no median, and nothing is ranked under 20 posts. Needs analytics:read.",
  },
) {}

/** A member with analytics:read reads their own workspace's social accounts; any other is not found. */
export const BestTimesLive = BestTimes.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return Effect.fn(function* ({ socialAccountId, days, timeZone }) {
      const actor = yield* memberWith(readAnalytics);
      const now = yield* DateTime.now;
      const known = yield* snapshots.socialAccount(actor.workspaceId, socialAccountId, {
        from: calendarDayOf(now),
        to: calendarDayOf(now),
      });
      if (Option.isNone(known)) return yield* SocialAccountNotFound.make({ socialAccountId });
      const settled = DateTime.toEpochMillis(now) - settlingHours * hour;
      const range = {
        from: calendarDayOf(DateTime.makeUnsafe(DateTime.toEpochMillis(now) - days * day)),
        to: calendarDayOf(now),
      };
      const weighed: Array<Weighed> = [];
      let after: Cursor | null = null;
      do {
        const page: { readonly posts: ReadonlyArray<PostRow>; readonly cursor: Cursor | null } =
          yield* snapshots.published(
            actor.workspaceId,
            { socialAccountId, range },
            { after, take: maxPage },
          );
        for (const row of page.posts) {
          if (row.latest !== null && DateTime.toEpochMillis(row.publishedAt) <= settled) {
            weighed.push({ publishedAt: row.publishedAt, metrics: row.latest });
          }
        }
        after = page.cursor;
      } while (after !== null);

      return bestTimesOf(weighed, timeZone);
    });
  }),
);
