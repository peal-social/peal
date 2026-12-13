import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { TimeZone } from "./TimeZone.ts";
import { fromWallClock, LocalDate, LocalTime } from "./WallClock.ts";

/**
 * When a post goes out: the instant, in UTC, and the zone it was chosen in,
 * so a calendar shows it on the wall clock its author picked.
 */
export const Schedule = Schema.Struct({ at: Schema.DateTimeUtc, timeZone: TimeZone });
export type Schedule = typeof Schedule.Type;

/**
 * The time a caller asks for: now, an instant, a date and a time of day on
 * a zone's wall clock, which `scheduleOf` turns into an instant by the rule
 * for times the clocks skip or repeat (`WallClock.ts`), or the next free
 * time of the queue the command names, in the queue's zone.
 */
export const When = Schema.Union([
  Schema.TaggedStruct("Now", { timeZone: TimeZone }),
  Schema.TaggedStruct("Instant", { at: Schema.DateTimeUtc, timeZone: TimeZone }),
  Schema.TaggedStruct("WallClock", { date: LocalDate, time: LocalTime, timeZone: TimeZone }),
  Schema.TaggedStruct("NextSlot", {}),
]);
export type When = typeof When.Type;

/**
 * How long before now a time may be and still mean now: a caller that
 * publishes now read its clock a moment before the model did.
 */
export const grace = Duration.minutes(1);

/**
 * How late a post may still go out, as after the servers were down at its
 * time. Later than that it is missed, never sent late.
 */
export const latenessLimit = Duration.hours(1);

/**
 * The instant a caller asked for, before it is judged against now: for the
 * queue's next free time, `next` (`nextSlotOf` in `Queue.aggregate.ts`).
 */
export const instantOf = (
  when: When,
  now: DateTime.Utc,
  next: DateTime.Utc = now,
): DateTime.Utc => {
  if (when._tag === "Now") return now;
  if (when._tag === "Instant") return when.at;
  if (when._tag === "WallClock") return fromWallClock(when.date, when.time, when.timeZone);
  return next;
};

/**
 * The schedule a time asked for at `now` gives: itself, `now` for a time up
 * to `grace` before it, and none for an earlier one.
 */
export const scheduleOf = (
  when: When,
  now: DateTime.Utc,
  next?: Schedule,
): Schedule | undefined => {
  if (when._tag === "NextSlot") return next;
  const at = instantOf(when, now);
  if (DateTime.isLessThan(at, DateTime.subtractDuration(now, grace))) return undefined;
  return { at: DateTime.isLessThan(at, now) ? now : at, timeZone: when.timeZone };
};

/** Whether a schedule's time passed more than `grace` before `now`. */
export const isPast = (schedule: Schedule, now: DateTime.Utc): boolean =>
  DateTime.isLessThan(schedule.at, DateTime.subtractDuration(now, grace));

/** Whether a post due at `at` is too late to send at `now`. */
export const isTooLate = (at: DateTime.Utc, now: DateTime.Utc): boolean =>
  Duration.isGreaterThan(DateTime.distance(at, now), latenessLimit);

/**
 * A calendar month in UTC, as `2026-11`: the period a plan counts the posts
 * going out in, wherever the workspace's members are.
 */
export const Month = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}$/u)).pipe(
  Schema.brand("Month"),
);
export type Month = typeof Month.Type;

/** The month (UTC) an instant falls in. */
export const monthOf = (at: DateTime.Utc): Month =>
  Month.make(DateTime.formatIsoDateUtc(at).slice(0, 7));
