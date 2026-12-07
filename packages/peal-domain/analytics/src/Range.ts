import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { CalendarDay, shiftCalendarDay } from "peal-domain-shared/CalendarDay";

/** The most days a range of a report covers. */
export const maxRangeDays = 366;

/** UTC days from `from` to `to`, both included. */
export const Range = Schema.Struct({ from: CalendarDay, to: CalendarDay });
export type Range = typeof Range.Type;

/** `from` comes after `to`, or the range is longer than a report covers. */
export class InvalidRange extends Domain.Rejection(
  "InvalidRange",
  { maxDays: Schema.Int },
  {
    httpApiStatus: 400,
    description: `The range must run forwards and cover ${maxRangeDays} days at most.`,
  },
) {}

const dayMillis = 24 * 60 * 60_000;
const millisOf = (day: CalendarDay): number => Date.parse(`${day}T00:00:00Z`);

/** The range, or why it cannot be one. */
export const checkRange = (range: Range): InvalidRange | undefined => {
  const days = (millisOf(range.to) - millisOf(range.from)) / dayMillis + 1;
  return days < 1 || days > maxRangeDays ? InvalidRange.make({ maxDays: maxRangeDays }) : undefined;
};

/** Whether a day falls in the range. */
export const inRange = (day: CalendarDay, range: Range): boolean =>
  day >= range.from && day <= range.to;

/** Every UTC calendar day from `from` to `to`, both included, oldest first. */
export const calendarDaysIn = (range: Range): ReadonlyArray<CalendarDay> => {
  const days: Array<CalendarDay> = [];
  for (let day = range.from; day <= range.to; day = shiftCalendarDay(day, 1)) days.push(day);
  return days;
};
