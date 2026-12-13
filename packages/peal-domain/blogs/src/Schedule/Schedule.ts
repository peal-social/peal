import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { TimeZone } from "./TimeZone.ts";
import { fromWallClock, LocalDate, LocalTime } from "./WallClock.ts";

// A copy of the publishing model's `Schedule/Schedule.ts`, less the month
// (articles count in no month's posts). `TimeZone.ts` and `WallClock.ts`
// are copied whole. All three belong in `peal-domain-shared`: until they
// move, keep the copies equal to publishing's.

/**
 * When an article goes out: the instant, in UTC, and the zone it was
 * chosen in, so a calendar shows it on the wall clock its author picked.
 */
export const Schedule = Schema.Struct({ at: Schema.DateTimeUtc, timeZone: TimeZone });
export type Schedule = typeof Schedule.Type;

/**
 * The time a caller asks for: now, an instant, or a date and a time of day
 * on a zone's wall clock, which `scheduleOf` turns into an instant by the
 * rule for times the clocks skip or repeat (`WallClock.ts`).
 */
export const When = Schema.Union([
  Schema.TaggedStruct("Now", { timeZone: TimeZone }),
  Schema.TaggedStruct("Instant", { at: Schema.DateTimeUtc, timeZone: TimeZone }),
  Schema.TaggedStruct("WallClock", { date: LocalDate, time: LocalTime, timeZone: TimeZone }),
]);
export type When = typeof When.Type;

/**
 * How long before now a time may be and still mean now: a caller that
 * publishes now read its clock a moment before the model did.
 */
export const grace = Duration.minutes(1);

/**
 * How late an article may still go out, as after the servers were down at
 * its time. Later than that it is missed, never sent late.
 */
export const latenessLimit = Duration.hours(1);

/** The instant a caller asked for, before it is judged against now. */
export const instantOf = (when: When, now: DateTime.Utc): DateTime.Utc => {
  if (when._tag === "Now") return now;
  if (when._tag === "Instant") return when.at;
  return fromWallClock(when.date, when.time, when.timeZone);
};

/**
 * The schedule a time asked for at `now` gives: itself, `now` for a time up
 * to `grace` before it, and none for an earlier one.
 */
export const scheduleOf = (when: When, now: DateTime.Utc): Schedule | undefined => {
  const at = instantOf(when, now);
  if (DateTime.isLessThan(at, DateTime.subtractDuration(now, grace))) return undefined;
  return { at: DateTime.isLessThan(at, now) ? now : at, timeZone: when.timeZone };
};

/** Whether something due at `at` is too late to send at `now`. */
export const isTooLate = (at: DateTime.Utc, now: DateTime.Utc): boolean =>
  Duration.isGreaterThan(DateTime.distance(at, now), latenessLimit);
