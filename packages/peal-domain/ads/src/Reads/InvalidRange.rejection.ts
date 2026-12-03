import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Day, daysBetween, maxRangeDays } from "./Totals.ts";

/** The range ends before it starts, or covers more days than insights are kept. */
export class InvalidRange extends Domain.Rejection(
  "InvalidRange",
  { maxDays: Schema.Int },
  {
    httpApiStatus: 400,
    description: `The range ends before it starts, or covers more than ${maxRangeDays} days, the time insights are kept.`,
  },
) {}

/** The refusal of a range, if it has one. */
export const checkRange = (range: {
  readonly since: Day;
  readonly until: Day;
}): InvalidRange | undefined => {
  const days = daysBetween(range.since, range.until);
  return days < 1 || days > maxRangeDays ? InvalidRange.make({ maxDays: maxRangeDays }) : undefined;
};
