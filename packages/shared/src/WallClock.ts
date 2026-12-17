import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { TimeZone } from "./TimeZone.ts";
import { zoneOf } from "./TimeZone.ts";

// Wall-clock resolution rules:
// - Spring-forward gap (non-existent wall clock): snaps to the first valid
//   instant right after the clocks jump (e.g. 02:30 -> 03:00 EDT).
// - Fall-back overlap (repeated wall clock): picks the earlier offset so
//   recurring schedules fire once on that calendar day.

const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

interface CalendarParts {
  readonly day: number;
  readonly month: number;
  readonly year: number;
}

const isCalendarDate = (date: CalendarParts): boolean =>
  Option.exists(
    DateTime.make(date),
    (midnight) => DateTime.getPartUtc(midnight, "day") === date.day,
  );

/** A calendar date without a time zone, e.g. `{ year: 2026, month: 12, day: 15 }`. */
export const LocalDate = Schema.Struct({
  day: between(1, 31),
  month: between(1, 12),
  year: between(1970, 9999),
}).check(Schema.makeFilter(isCalendarDate, { expected: "a calendar date" }));
export type LocalDate = typeof LocalDate.Type;

/** A wall-clock time of day to the minute, e.g. `{ hour: 9, minute: 30 }`. */
export const LocalTime = Schema.Struct({
  hour: between(0, 23),
  minute: between(0, 59),
});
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

// Bisects the millisecond transition between two instants straddling a DST jump.
const transitionBetween = (before: DateTime.Zoned, after: DateTime.Zoned): DateTime.Zoned => {
  const offsetAfter = DateTime.zonedOffset(after);
  let low = DateTime.toEpochMillis(before);
  let high = DateTime.toEpochMillis(after);

  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    const probe = DateTime.mapEpochMillis(after, () => middle);

    if (DateTime.zonedOffset(probe) === offsetAfter) {
      high = middle;
    } else {
      low = middle;
    }
  }

  return DateTime.mapEpochMillis(after, () => high);
};

/** Resolves a wall-clock `LocalDate` + `LocalTime` in `timeZone` into a UTC instant. */
export const fromWallClock = (
  date: LocalDate,
  time: LocalTime,
  timeZone: TimeZone,
): DateTime.Utc => {
  const zone = zoneOf(timeZone);
  const wallClock = DateTime.makeUnsafe({ ...date, ...time });
  const earlier = DateTime.setZone(wallClock, zone, {
    adjustForTimeZone: true,
    disambiguation: "earlier",
  });

  if (showsWallClock(earlier, date, time)) {
    return DateTime.toUtc(earlier);
  }

  const later = DateTime.setZone(wallClock, zone, {
    adjustForTimeZone: true,
    disambiguation: "later",
  });

  return DateTime.toUtc(transitionBetween(earlier, later));
};
