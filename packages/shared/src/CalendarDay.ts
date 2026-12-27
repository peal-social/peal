import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

export interface CalendarParts {
  readonly day: number;
  readonly month: number;
  readonly year: number;
}

const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

const daysInMonth = (year: number, month: number): number => {
  if (month === 2) {
    return isLeapYear(year) ? 29 : 28;
  }

  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
};

/** Validates that a Gregorian calendar date exists (e.g. rejects 2026-02-31 and non-leap Feb 29). */
export const isCalendarDate = (date: CalendarParts): boolean =>
  date.year >= 1970 &&
  date.year <= 9999 &&
  date.month >= 1 &&
  date.month <= 12 &&
  date.day >= 1 &&
  date.day <= daysInMonth(date.year, date.month);

/** Howard Hinnant's civil-to-days algorithm (exact Gregorian days since 1970-01-01, no Date allocation). */
export const daysFromCivil = ({ day, month, year }: CalendarParts): number => {
  const yearFromMarch = month <= 2 ? year - 1 : year;
  const era = Math.floor(yearFromMarch / 400);
  const yearOfEra = yearFromMarch - era * 400;
  const monthFromMarch = month + (month > 2 ? -3 : 9);
  const dayOfYear = Math.floor((153 * monthFromMarch + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;

  return era * 146_097 + dayOfEra - 719_468;
};

const isValidCalendarDayString = (value: string): boolean => {
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));

  return isCalendarDate({ day, month, year });
};

/** A UTC calendar day formatted as `YYYY-MM-DD`. */
export const CalendarDay = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u),
  Schema.makeFilter(isValidCalendarDayString, { expected: "a valid YYYY-MM-DD calendar date" }),
).pipe(Schema.brand("CalendarDay"));
export type CalendarDay = typeof CalendarDay.Type;

/** The UTC day an instant falls in. */
export const calendarDayOf = (instant: DateTime.Utc): CalendarDay =>
  CalendarDay.make(DateTime.formatIsoDateUtc(instant));

/** The first instant (`00:00:00Z`) of a UTC calendar day. */
export const instantOf = (day: CalendarDay): DateTime.Utc => {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const dayOfMonth = Number(day.slice(8, 10));

  return DateTime.makeUnsafe(daysFromCivil({ day: dayOfMonth, month, year }) * 86_400_000);
};
