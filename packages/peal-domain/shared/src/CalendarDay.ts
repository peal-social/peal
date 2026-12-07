import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

/** A UTC day as `YYYY-MM-DD`: the period both models keep books by. */
export const CalendarDay = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)).pipe(
  Schema.brand("CalendarDay"),
);
export type CalendarDay = typeof CalendarDay.Type;

/** The day (UTC) an instant falls in. */
export const calendarDayOf = (instant: DateTime.Utc): CalendarDay =>
  CalendarDay.make(DateTime.formatIsoDateUtc(instant));

/** A calendar day as its first instant (UTC). */
export const instantOf = (day: CalendarDay): DateTime.Utc =>
  DateTime.makeUnsafe(`${day}T00:00:00Z`);

const dayMillis = 24 * 60 * 60_000;

/** The UTC calendar day `by` days after `day` (before, when negative). */
export const shiftCalendarDay = (day: CalendarDay, by: number): CalendarDay =>
  calendarDayOf(DateTime.makeUnsafe(DateTime.toEpochMillis(instantOf(day)) + by * dayMillis));
