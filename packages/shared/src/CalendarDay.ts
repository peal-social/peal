import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

/** A UTC calendar day formatted as `YYYY-MM-DD`. */
export const CalendarDay = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)).pipe(
  Schema.brand("CalendarDay"),
);
export type CalendarDay = typeof CalendarDay.Type;

/** The UTC day an instant falls in. */
export const calendarDayOf = (instant: DateTime.Utc): CalendarDay =>
  CalendarDay.make(DateTime.formatIsoDateUtc(instant));

/** The first instant (`00:00:00Z`) of a UTC calendar day. */
export const instantOf = (day: CalendarDay): DateTime.Utc =>
  DateTime.makeUnsafe(`${day}T00:00:00Z`);
