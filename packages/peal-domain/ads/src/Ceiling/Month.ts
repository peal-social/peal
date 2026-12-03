import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { type TimeZone, zoneOf } from "../TimeZone.ts";

/** A calendar month of an ad account's time zone, written `2026-11`. */
export const Month = Schema.String.check(Schema.isPattern(/^\d{4}-(0[1-9]|1[0-2])$/u)).pipe(
  Schema.brand("Month"),
);
export type Month = typeof Month.Type;

const monthOf = (instant: DateTime.Utc, timeZone: TimeZone): Month => {
  const { year, month } = DateTime.toParts(DateTime.setZone(instant, zoneOf(timeZone)));
  return Month.make(`${year}-${String(month).padStart(2, "0")}`);
};

/**
 * The calendar months of the zone a run touches, in order. A run counts
 * whole in each of them: Peal cannot know in advance which month the
 * network spends a budget in. A run is 90 days at most, so four months.
 */
export const monthsTouched = (
  from: DateTime.Utc,
  to: DateTime.Utc,
  timeZone: TimeZone,
): ReadonlyArray<Month> => {
  const last = monthOf(to, timeZone);
  const first = monthOf(from, timeZone);
  const months: Array<Month> = [];
  let year = Number(first.slice(0, 4));
  let month = Number(first.slice(5, 7));
  // The bound stops a range nothing asks for.
  for (let count = 0; count < 12; count += 1) {
    const current = Month.make(`${year}-${String(month).padStart(2, "0")}`);
    months.push(current);
    if (current >= last) break;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
};
