import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { daysFromCivil, isCalendarDate } from "./CalendarDay.ts";
import type { TimeZone } from "./TimeZone.ts";

// Wall-clock resolution rules:
// - Spring-forward gap (non-existent wall clock): snaps to the first valid
//   instant right after the clocks jump (e.g. 02:30 -> 03:00 EDT).
// - Fall-back overlap (repeated wall clock): picks the earlier offset so
//   recurring schedules fire once on that calendar day.

const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

const utcEpochMillis = ({
  day,
  hour,
  minute,
  month,
  second = 0,
  year,
}: LocalDate & LocalTime & { readonly second?: number }): number =>
  daysFromCivil({ day, month, year }) * 86_400_000 + ((hour * 60 + minute) * 60 + second) * 1000;

/** A calendar date without a time zone, e.g. `{ year: 2026, month: 12, day: 15 }`. */
export const LocalDate = Schema.Struct({
  day: between(1, 31),
  month: between(1, 12),
  year: between(1970, 9999),
}).check(Schema.makeFilter(isCalendarDate, { expected: "a calendar date" }));
export type LocalDate = typeof LocalDate.Type;

/** A wall-clock time of day to the minute, e.g. `{ hour: 9, minute: 30 }`. */
export const LocalTime = Schema.Struct({
  hour: between(0, 23),
  minute: between(0, 59),
});
export type LocalTime = typeof LocalTime.Type;

const UTC_TIME_ZONES = new Set(["UTC", "Etc/UTC", "GMT", "Etc/GMT", "Etc/GMT+0", "Etc/GMT-0"]);
const wallClockFormatters = new Map<string, Intl.DateTimeFormat>();

const getWallClockFormatter = (timeZone: string): Intl.DateTimeFormat => {
  const cached = wallClockFormatters.get(timeZone);

  if (cached !== undefined) {
    return cached;
  }

  const formatter = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    timeZone,
    year: "numeric",
  });
  wallClockFormatters.set(timeZone, formatter);

  return formatter;
};

// Computes `localWallClockEpochMs - utcEpochMs` for `epochMs` using `formatToParts` directly.
const offsetMillisAt = (formatter: Intl.DateTimeFormat, epochMs: number): number => {
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of formatter.formatToParts(epochMs)) {
    const type = part.type;

    if (type === "year") {
      year = Number(part.value);
    } else if (type === "month") {
      month = Number(part.value);
    } else if (type === "day") {
      day = Number(part.value);
    } else if (type === "hour") {
      hour = Number(part.value);
      if (hour === 24) {
        hour = 0;
      }
    } else if (type === "minute") {
      minute = Number(part.value);
    } else if (type === "second") {
      second = Number(part.value);
    }
  }

  const flooredMs = Math.floor(epochMs / 1000) * 1000;

  return utcEpochMillis({ day, hour, minute, month, second, year }) - flooredMs;
};

// Bisects the exact millisecond of a DST transition between `beforeMs` and `afterMs`.
// Probes whole-minute boundaries first (6 steps for a 1-hour gap vs 22 ms steps) and
// refines to millisecond precision only if the transition is sub-minute.
const transitionBetweenMs = (
  formatter: Intl.DateTimeFormat,
  {
    afterMs,
    beforeMs,
    offsetAfter,
  }: { readonly afterMs: number; readonly beforeMs: number; readonly offsetAfter: number },
): number => {
  let low = beforeMs;
  let high = afterMs;

  if (high - low > 60_000) {
    let lowMin = Math.floor(low / 60_000);
    let highMin = Math.ceil(high / 60_000);

    while (highMin - lowMin > 1) {
      const midMin = Math.floor((lowMin + highMin) / 2);

      if (offsetMillisAt(formatter, midMin * 60_000) === offsetAfter) {
        highMin = midMin;
      } else {
        lowMin = midMin;
      }
    }

    const candidateMs = highMin * 60_000;

    if (
      candidateMs > low &&
      candidateMs <= high &&
      offsetMillisAt(formatter, candidateMs) === offsetAfter &&
      offsetMillisAt(formatter, candidateMs - 1) !== offsetAfter
    ) {
      return candidateMs;
    }

    low = Math.max(low, lowMin * 60_000);
    high = Math.min(high, candidateMs);
  }

  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);

    if (offsetMillisAt(formatter, middle) === offsetAfter) {
      high = middle;
    } else {
      low = middle;
    }
  }

  return high;
};

/** Resolves a wall-clock `LocalDate` + `LocalTime` in `timeZone` into a UTC instant. */
export const fromWallClock = (
  date: LocalDate,
  time: LocalTime,
  timeZone: TimeZone,
): DateTime.Utc => {
  const wallMs = utcEpochMillis({
    day: date.day,
    hour: time.hour,
    minute: time.minute,
    month: date.month,
    year: date.year,
  });

  if (UTC_TIME_ZONES.has(timeZone)) {
    return DateTime.makeUnsafe(wallMs);
  }

  const formatter = getWallClockFormatter(timeZone);
  const offsetBefore = offsetMillisAt(formatter, wallMs - 86_400_000);
  const offsetAfter = offsetMillisAt(formatter, wallMs + 86_400_000);

  if (offsetBefore === offsetAfter) {
    const candidate = wallMs - offsetBefore;

    if (offsetMillisAt(formatter, candidate) === offsetBefore) {
      return DateTime.makeUnsafe(candidate);
    }
  }

  // Day contains (or is adjacent to) a zone offset transition.
  const earlierOffset = Math.max(offsetBefore, offsetAfter);
  const laterOffset = Math.min(offsetBefore, offsetAfter);
  const earlierCandidate = wallMs - earlierOffset;
  const laterCandidate = wallMs - laterOffset;

  // Prefer the earlier instant for fall-back overlaps; also succeeds for pre-transition instants.
  if (offsetMillisAt(formatter, earlierCandidate) === earlierOffset) {
    return DateTime.makeUnsafe(earlierCandidate);
  }

  if (offsetMillisAt(formatter, laterCandidate) === laterOffset) {
    return DateTime.makeUnsafe(laterCandidate);
  }

  // Spring-forward gap: wall clock does not exist; snap to exact transition instant.
  const gapBefore = Math.min(earlierCandidate, laterCandidate);
  const gapAfter = Math.max(earlierCandidate, laterCandidate);
  const afterTransitionOffset = offsetMillisAt(formatter, gapAfter);

  return DateTime.makeUnsafe(
    transitionBetweenMs(formatter, {
      afterMs: gapAfter,
      beforeMs: gapBefore,
      offsetAfter: afterTransitionOffset,
    }),
  );
};
