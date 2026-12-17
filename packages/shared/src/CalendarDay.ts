import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

/** A UTC calendar day formatted as `YYYY-MM-DD`. */
export const CalendarDay = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u)).pipe(
  Schema.brand("CalendarDay"),
);
export type CalendarDay = typeof CalendarDay.Type;

const daysFromCivil = (year: number, month: number, day: number): number => {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const m = month + (month > 2 ? -3 : 9);
  const doy = Math.floor((153 * m + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;

  return era * 146_097 + doe - 719_468;
};

/** The UTC day an instant falls in. */
export const calendarDayOf = (instant: DateTime.Utc): CalendarDay =>
  CalendarDay.make(DateTime.formatIsoDateUtc(instant));

/** The first instant (`00:00:00Z`) of a UTC calendar day. */
export const instantOf = (day: CalendarDay): DateTime.Utc => {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const dayOfMonth = Number(day.slice(8, 10));

  return DateTime.makeUnsafe(daysFromCivil(year, month, dayOfMonth) * 86_400_000);
};
