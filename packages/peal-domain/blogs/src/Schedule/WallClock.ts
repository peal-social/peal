import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type TimeZone, zoneOf } from "./TimeZone.ts";

// From packages/peal-server/src/shared/domain/wall-clock.ts on main.
//
// A wall-clock time is a date and a time of day as people read them in a
// zone, before any daylight-saving rule turns them into an instant.
//
// - A time the clocks skip (spring forward) does not exist. It moves to the
//   first valid instant, the moment the clocks jump: 02:30 on 29 March 2026
//   in Paris is 03:00 CEST (01:00 UTC). This is not Temporal's
//   "compatible" rule, Effect's default, which would make it 03:30.
// - A time the clocks repeat (fall back) happens twice. It takes the first,
//   the earlier offset: 02:30 on 25 October 2026 in Paris is 02:30 CEST
//   (00:30 UTC), so a daily post goes out once that day.

const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

interface CalendarParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

// The day must exist in that month: 30 February rolls over to March.
const isCalendarDate = (date: CalendarParts): boolean =>
  Option.exists(
    DateTime.make(date),
    (midnight) => DateTime.getPartUtc(midnight, "day") === date.day,
  );

/** A calendar date, such as 29 March 2026, in no zone. */
export const LocalDate = Schema.Struct({
  year: between(1970, 9999),
  month: between(1, 12),
  day: between(1, 31),
}).check(Schema.makeFilter(isCalendarDate, { expected: "a calendar date" }));
export type LocalDate = typeof LocalDate.Type;

/** A time of day to the minute, such as 09:30. */
export const LocalTime = Schema.Struct({ hour: between(0, 23), minute: between(0, 59) });
export type LocalTime = typeof LocalTime.Type;

const showsWallClock = (zoned: DateTime.Zoned, date: LocalDate, time: LocalTime): boolean => {
  const parts = DateTime.toParts(zoned);
  return (
    parts.year === date.year &&
    parts.month === date.month &&
    parts.day === date.day &&
    parts.hour === time.hour &&
    parts.minute === time.minute
  );
};

// The first instant on the new offset, found by bisecting the milliseconds
// between an instant before a transition and one after it. Transitions do
// not always fall on the hour, so the search assumes nothing about where the
// gap starts.
const transitionBetween = (before: DateTime.Zoned, after: DateTime.Zoned): DateTime.Zoned => {
  const offsetAfter = DateTime.zonedOffset(after);
  let low = DateTime.toEpochMillis(before);
  let high = DateTime.toEpochMillis(after);
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    const probe = DateTime.mapEpochMillis(after, () => middle);
    if (DateTime.zonedOffset(probe) === offsetAfter) high = middle;
    else low = middle;
  }
  return DateTime.mapEpochMillis(after, () => high);
};

/**
 * The instant a wall-clock date and time names in a zone, by the rule above
 * for times the clocks skip or repeat.
 */
export const fromWallClock = (
  date: LocalDate,
  time: LocalTime,
  timeZone: TimeZone,
): DateTime.Utc => {
  const zone = zoneOf(timeZone);
  const wallClock = DateTime.makeUnsafe({ ...date, ...time });
  // "earlier" takes the first of two repeated times. In a gap it lands
  // before the jump, on another wall clock.
  const earlier = DateTime.setZone(wallClock, zone, {
    adjustForTimeZone: true,
    disambiguation: "earlier",
  });
  if (showsWallClock(earlier, date, time)) return DateTime.toUtc(earlier);
  // In a gap, "later" lands after the jump, so the transition lies between.
  const later = DateTime.setZone(wallClock, zone, {
    adjustForTimeZone: true,
    disambiguation: "later",
  });
  return DateTime.toUtc(transitionBetween(earlier, later));
};
