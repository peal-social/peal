import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

/** A calendar day (UTC) as `YYYY-MM-DD`: the day of an account peak. */
export const CalendarDay = Schema.String.check(
  Schema.isPattern(/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/u),
).pipe(Schema.brand("CalendarDay"));
export type CalendarDay = typeof CalendarDay.Type;

/** The day (UTC) an instant falls in. */
export const dayOf = (instant: DateTime.Utc): CalendarDay =>
  CalendarDay.make(DateTime.formatIsoDateUtc(instant));

/** A day's first instant (UTC). */
export const startOfDay = (day: CalendarDay): DateTime.Utc =>
  DateTime.makeUnsafe(`${day}T00:00:00Z`);

/** The day after. */
export const nextDay = (day: CalendarDay): CalendarDay =>
  dayOf(DateTime.add(startOfDay(day), { days: 1 }));
