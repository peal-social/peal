import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { type TimeZone, zoneOf } from "./TimeZone.ts";
import { fromWallClock, type LocalDate, LocalTime } from "./WallClock.ts";

// From packages/peal-server/src/shared/domain/wall-clock.ts and
// publishing/domain/queue.ts on main.

export const Weekday = Schema.Literals([
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
]);
export type Weekday = typeof Weekday.Type;

// DateTime numbers weekdays from Sunday, 0, to Saturday, 6.
const weekdayNumbers: Readonly<Record<Weekday, number>> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

const weekdaysByNumber: ReadonlyArray<Weekday> = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

/** The weekday for a JavaScript / Effect DateTime `weekDay` number (0 = Sunday .. 6 = Saturday). */
export const weekdayOfNumber = (day: number): Weekday => weekdaysByNumber[day] ?? "sunday";

/** A time of the week: a weekday and a wall-clock time, to the minute. */
export const WeeklyTime = Schema.Struct({ day: Weekday, time: LocalTime });
export type WeeklyTime = typeof WeeklyTime.Type;

const midnightUtc = (date: LocalDate): DateTime.Utc =>
  DateTime.makeUnsafe({ ...date, hour: 0, minute: 0 });

const dateOf = (at: DateTime.DateTime): LocalDate => {
  const parts = DateTime.toParts(at);
  return { year: parts.year, month: parts.month, day: parts.day };
};

export const addDays = (date: LocalDate, days: number): LocalDate =>
  dateOf(DateTime.add(midnightUtc(date), { days }));

export const isWeekday = (date: LocalDate, weekday: Weekday): boolean =>
  DateTime.getPartUtc(midnightUtc(date), "weekDay") === weekdayNumbers[weekday];

/** The date an instant falls on in a zone. */
export const localDateOf = (at: DateTime.Utc, timeZone: TimeZone): LocalDate =>
  dateOf(DateTime.setZone(at, zoneOf(timeZone)));

export interface WallClock {
  readonly date: LocalDate;
  readonly time: LocalTime;
  readonly day: Weekday;
}

/** The wall-clock date, time, and weekday an instant shows in a zone. */
export const wallClockOf = (at: DateTime.Utc, timeZone: TimeZone): WallClock => {
  const parts = DateTime.toParts(DateTime.setZone(at, zoneOf(timeZone)));
  return {
    date: { year: parts.year, month: parts.month, day: parts.day },
    time: { hour: parts.hour, minute: parts.minute },
    day: weekdayOfNumber(parts.weekDay),
  };
};

const pad2 = (value: number): string => String(value).padStart(2, "0");

/** Formats a local date as `YYYY-MM-DD`. */
export const formatLocalDate = (date: LocalDate): string =>
  `${String(date.year).padStart(4, "0")}-${pad2(date.month)}-${pad2(date.day)}`;

/** Formats a local time as `HH:MM`. */
export const formatLocalTime = (time: LocalTime): string =>
  `${pad2(time.hour)}:${pad2(time.minute)}`;

const minutesOf = (time: LocalTime) => time.hour * 60 + time.minute;

/**
 * The first instant of a week's times strictly after `after` and no later
 * than `until` that `accept` takes, in order: each weekday and time in the
 * zone, through `fromWallClock`. A time the clocks skip moves to the moment
 * they jump, so two times in the gap are one instant, tried once; a time
 * they repeat happens once, at its earlier offset. None when no time
 * within the bounds is accepted.
 */
export const firstInstant = (
  week: ReadonlyArray<WeeklyTime>,
  timeZone: TimeZone,
  after: DateTime.Utc,
  until: DateTime.Utc,
  accept: (at: DateTime.Utc) => boolean,
): DateTime.Utc | undefined => {
  if (week.length === 0) return undefined;
  const byTime = week.toSorted((left, right) => minutesOf(left.time) - minutesOf(right.time));
  const first = localDateOf(after, timeZone);
  let last = after;
  // A wall-clock time of a date names an instant of that date, so the days
  // are read from the local date of `after` on, each day's times in order,
  // and every instant is later than the one before it. A day that starts
  // more than a day after `until` in UTC ends the search in every zone.
  for (let offset = 0; ; offset += 1) {
    const date = addDays(first, offset);
    if (DateTime.isGreaterThan(midnightUtc(date), DateTime.add(until, { days: 1 })))
      return undefined;
    for (const { day, time } of byTime) {
      if (!isWeekday(date, day)) continue;
      const at = fromWallClock(date, time, timeZone);
      if (DateTime.isGreaterThan(at, until)) return undefined;
      if (DateTime.isGreaterThan(at, last)) {
        last = at;
        if (accept(at)) return at;
      }
    }
  }
};

/** The first `count` instants of a week's times after `after` and no later than `until`. */
export const instantsBetween = (
  week: ReadonlyArray<WeeklyTime>,
  timeZone: TimeZone,
  after: DateTime.Utc,
  until: DateTime.Utc,
  count: number,
): ReadonlyArray<DateTime.Utc> => {
  const found: Array<DateTime.Utc> = [];
  firstInstant(week, timeZone, after, until, (at) => {
    found.push(at);
    return found.length >= count;
  });
  return found;
};

/** Whether a week names each weekday and time once. */
export const isEachOnce = (week: ReadonlyArray<WeeklyTime>): boolean =>
  new Set(week.map(({ day, time }) => `${day}@${time.hour}:${time.minute}`)).size === week.length;
