import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { fnv1a } from "../Hash.ts";

/**
 * The week a digest tells, named by the Monday it began, in UTC, as readers'
 * time zones are not known: `2026-11-23` tells the 23rd to the 29th, and
 * goes out on Monday the 30th with the week ahead.
 */
export const Week = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)).pipe(
  Schema.brand("Week"),
);
export type Week = typeof Week.Type;

const mondayOf = (at: DateTime.Utc): DateTime.Utc =>
  DateTime.startOf(at, "week", { weekStartsOn: 1 });

/** The week a digest sent at `at` tells: the one that ended at the last Monday's midnight UTC. */
export const weekOf = (at: DateTime.Utc): Week =>
  Week.make(at.pipe(mondayOf, DateTime.subtract({ days: 7 }), DateTime.formatIsoDateUtc));

/** The first and last minute of Monday a digest goes out in, from 06:00 to 11:59 UTC. */
const firstMinute = 6 * 60;
const spreadMinutes = 6 * 60;

/** The minute of the spread a person's digest goes at: the same every week. */
export const spreadOf = (userId: string): number => fnv1a(userId) % spreadMinutes;

/**
 * When a person's next digest goes, strictly after `after`: Monday, at a
 * minute of their own between 06:00 and 11:59 UTC, so a server's digests
 * do not all leave at once.
 */
export const digestAt = (userId: string, after: DateTime.Utc): DateTime.Utc => {
  const thisWeek = DateTime.add(mondayOf(after), { minutes: firstMinute + spreadOf(userId) });
  return DateTime.isGreaterThan(thisWeek, after) ? thisWeek : DateTime.add(thisWeek, { days: 7 });
};
