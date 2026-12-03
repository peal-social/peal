import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { type TimeZone, zoneOf } from "../Schedule/TimeZone.ts";
import { fromWallClock, LocalDate, type LocalTime } from "../Schedule/WallClock.ts";
import { addDays, localDateOf } from "../Schedule/Week.ts";

// From packages/peal-server/src/publishing/domain/recycling-interval.ts and
// recycling-rule.ts on main.

/** The longest interval of each unit a rule repeats at. */
export const maxInterval = { days: 365, weeks: 52, months: 12 } as const;

/** The most occurrences a rule makes, its source counted: the ceiling of a `count`. */
export const maxOccurrences = 100;

/** The fewest occurrences a `count` asks for: the source and one more. */
export const minOccurrences = 2;

export const Unit = Schema.Literals(["days", "weeks", "months"]);
export type Unit = typeof Unit.Type;

/** How long a rule waits from one occurrence to the next: 1 to 365 days, 1 to 52 weeks or 1 to 12 months. */
export const Interval = Schema.Struct({
  count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  unit: Unit,
}).check(
  Schema.makeFilter(
    (interval: { readonly count: number; readonly unit: Unit }) =>
      interval.count <= maxInterval[interval.unit],
    {
      expected: "at most 365 days, 52 weeks or 12 months",
    },
  ),
);
export type Interval = typeof Interval.Type;

/** How a rule ends: after so many occurrences, its source counted, on a last day, both, or neither (then `maxOccurrences`). */
export const Ending = Schema.Struct({
  count: Schema.NullOr(
    Schema.Int.check(Schema.isBetween({ minimum: minOccurrences, maximum: maxOccurrences })),
  ),
  until: Schema.NullOr(LocalDate),
});
export type Ending = typeof Ending.Type;

const daysIn = (year: number, month: number): number =>
  addDays(
    month === 12 ? { year: year + 1, month: 1, day: 1 } : { year, month: month + 1, day: 1 },
    -1,
  ).day;

// `months` months after `date`, on the same day, or the month's last when it
// is shorter: 31 January and a month is 28 February.
const addMonths = (date: LocalDate, months: number): LocalDate => {
  const total = date.year * 12 + (date.month - 1) + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  return { year, month, day: Math.min(date.day, daysIn(year, month)) };
};

const timeOf = (at: DateTime.Utc, timeZone: TimeZone): LocalTime => {
  const { hour, minute } = DateTime.toParts(DateTime.setZone(at, zoneOf(timeZone)));
  return { hour, minute };
};

/**
 * The instant of a rule's `step`-th interval after `anchor`, the time its
 * source had: the same wall-clock time in `timeZone`, `step` intervals
 * later, a month shorter than the anchor's day taking its last day.
 * Counted from the anchor, never from the step before, so 31 January
 * monthly is 28 February, then 31 March. A time the clocks skip moves to
 * the moment they jump.
 */
export const dueAt = (
  interval: Interval,
  anchor: DateTime.Utc,
  timeZone: TimeZone,
  step: number,
): DateTime.Utc => {
  const date = localDateOf(anchor, timeZone);
  const span = interval.count * step;
  const day =
    interval.unit === "months"
      ? addMonths(date, span)
      : addDays(date, interval.unit === "weeks" ? span * 7 : span);
  return fromWallClock(day, timeOf(anchor, timeZone), timeZone);
};

const dayLength = 86_400_000;

/**
 * The first of a rule's due instants strictly after `after`, one interval
 * after the anchor at the earliest. Missed intervals are skipped, never
 * made up for.
 */
export const nextDueAfter = (
  interval: Interval,
  anchor: DateTime.Utc,
  timeZone: TimeZone,
  after: DateTime.Utc,
): DateTime.Utc => {
  const from = localDateOf(anchor, timeZone);
  const to = localDateOf(after, timeZone);
  // A step a little before the answer, so the walk is short: daylight
  // saving moves an instant by hours, never by a whole interval.
  const elapsed =
    interval.unit === "months"
      ? ((to.year - from.year) * 12 + (to.month - from.month)) / interval.count
      : (DateTime.toEpochMillis(after) - DateTime.toEpochMillis(anchor)) /
        (dayLength * interval.count * (interval.unit === "weeks" ? 7 : 1));
  let step = Math.max(1, Math.floor(elapsed) - 1);
  for (;;) {
    const at = dueAt(interval, anchor, timeZone, step);
    if (DateTime.isGreaterThan(at, after)) return at;
    step += 1;
  }
};

const dayNumber = (date: LocalDate) => date.year * 10_000 + date.month * 100 + date.day;

/** Whether the `number`-th occurrence, going out at `at`, is one the rule still makes: within its count and its last day. */
export const isWithinEnding = (
  ending: Ending,
  timeZone: TimeZone,
  number: number,
  at: DateTime.Utc,
): boolean =>
  number <= (ending.count ?? maxOccurrences) &&
  number <= maxOccurrences &&
  (ending.until === null || dayNumber(localDateOf(at, timeZone)) <= dayNumber(ending.until));

/** The later of two instants. */
export const later = (left: DateTime.Utc, right: DateTime.Utc): DateTime.Utc =>
  DateTime.isGreaterThan(left, right) ? left : right;
