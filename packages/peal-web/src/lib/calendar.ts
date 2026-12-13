import * as DateTime from "effect/DateTime";
import { type TimeZone, zoneOf } from "peal-domain-shared/TimeZone";
import { formatCivilShortDate, formatMonthYear } from "#lib/intl-cache";

export const pad2 = (value: number): string => String(value).padStart(2, "0");

export interface CivilDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export interface CalendarDayCell {
  readonly iso: string;
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly utcMidnightMs: number;
  readonly inCurrentMonth: boolean;
}

const MS_PER_DAY = 86_400_000;

const daysInMonth = (year: number, month: number): number => {
  if (month === 2) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  }
  if (month === 4 || month === 6 || month === 9 || month === 11) {
    return 30;
  }
  return 31;
};

/** Parses a strict valid `YYYY-MM-DD` calendar date, rejecting impossible dates like `2026-02-31`. */
export const parseIsoDate = (raw: string | null | undefined): CivilDate | null => {
  if (raw === undefined || raw === null) {
    return null;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(raw.trim());
  if (match === null) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (
    year < 1970 ||
    year > 2199 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month)
  ) {
    return null;
  }
  return { year, month, day };
};

export const formatIsoDate = (date: CivilDate): string =>
  `${date.year}-${pad2(date.month)}-${pad2(date.day)}`;

export const utcMidnightOf = (date: CivilDate): number =>
  DateTime.toEpochMillis(
    DateTime.makeUnsafe({
      year: date.year,
      month: date.month,
      day: date.day,
      hours: 0,
      minutes: 0,
      seconds: 0,
      millis: 0,
    }),
  );

const civilFromUtcMs = (ms: number): CivilDate => {
  const parts = DateTime.toPartsUtc(DateTime.makeUnsafe(ms));
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
  };
};

export const addDays = (date: CivilDate, deltaDays: number): CivilDate =>
  civilFromUtcMs(utcMidnightOf(date) + deltaDays * MS_PER_DAY);

/** Adds `deltaMonths` to a civil date, clamping day to the target month's last day. */
export const addMonths = (date: CivilDate, deltaMonths: number): CivilDate => {
  const totalMonths = date.year * 12 + (date.month - 1) + deltaMonths;
  const year = Math.floor(totalMonths / 12);
  const month = (((totalMonths % 12) + 12) % 12) + 1;
  return {
    year,
    month,
    day: Math.min(date.day, daysInMonth(year, month)),
  };
};

/** ISO 8601 Monday-first weekday index (`0 = Mon` .. `6 = Sun`). */
export const isoWeekdayOf = (date: CivilDate): number =>
  (DateTime.toPartsUtc(DateTime.makeUnsafe(utcMidnightOf(date))).weekDay + 6) % 7;

export const startOfIsoWeek = (date: CivilDate): CivilDate => addDays(date, -isoWeekdayOf(date));

const toCell = (date: CivilDate, currentMonth: number): CalendarDayCell => ({
  iso: formatIsoDate(date),
  year: date.year,
  month: date.month,
  day: date.day,
  utcMidnightMs: utcMidnightOf(date),
  inCurrentMonth: date.month === currentMonth,
});

/** Builds a Monday-first month grid covering all days of `anchor`'s month in full 7-day rows. */
export const buildMonthGridDays = (anchor: CivilDate): ReadonlyArray<CalendarDayCell> => {
  const firstOfMonth: CivilDate = { year: anchor.year, month: anchor.month, day: 1 };
  const lastOfMonth: CivilDate = {
    year: anchor.year,
    month: anchor.month,
    day: daysInMonth(anchor.year, anchor.month),
  };

  const gridStart = startOfIsoWeek(firstOfMonth);
  const gridEnd = addDays(lastOfMonth, 6 - isoWeekdayOf(lastOfMonth));
  const totalDays =
    Math.round((utcMidnightOf(gridEnd) - utcMidnightOf(gridStart)) / MS_PER_DAY) + 1;

  return Array.from({ length: totalDays }, (_, index) =>
    toCell(addDays(gridStart, index), anchor.month),
  );
};

/** Builds a 7-day Monday-first week containing `anchor`. */
export const buildWeekDays = (anchor: CivilDate): ReadonlyArray<CalendarDayCell> => {
  const start = startOfIsoWeek(anchor);
  return Array.from({ length: 7 }, (_, index) => {
    const day = addDays(start, index);
    return toCell(day, anchor.month);
  });
};

export interface CalendarQueryRange {
  readonly from: DateTime.Utc;
  readonly before: DateTime.Utc;
}

/**
 * Pads the visible calendar range by ±1 day in UTC (`[first - 1d, last + 2d)`)
 * so posts in any timezone (`UTC-12`..`UTC+14`) are never clipped at edges.
 */
export const periodQueryRange = (days: ReadonlyArray<CalendarDayCell>): CalendarQueryRange => {
  const first = days[0];
  const last = days.at(-1);
  const fromMs = (first?.utcMidnightMs ?? 0) - MS_PER_DAY;
  const beforeMs = (last?.utcMidnightMs ?? 0) + 2 * MS_PER_DAY;
  return {
    from: DateTime.makeUnsafe(fromMs),
    before: DateTime.makeUnsafe(beforeMs),
  };
};

/** Buckets a UTC instant into its local civil `YYYY-MM-DD` date string in `timeZone`. */
export const localDateKeyOfUtc = (utc: DateTime.Utc, timeZone: TimeZone): string => {
  const zoned = DateTime.setZone(utc, zoneOf(timeZone));
  const parts = DateTime.toParts(zoned);
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
};

/** Formats the visible calendar heading (`"June 2026"` for Month, `"Jun 15 – 21, 2026"` for Week). */
export const formatPeriodHeading = (
  mode: "month" | "week",
  anchor: CivilDate,
  days: ReadonlyArray<CalendarDayCell>,
): string => {
  if (mode === "month") {
    return formatMonthYear(utcMidnightOf({ year: anchor.year, month: anchor.month, day: 1 }));
  }
  const first = days[0];
  const last = days.at(-1);
  if (first === undefined || last === undefined) {
    return formatMonthYear(utcMidnightOf(anchor));
  }
  const startLabel = formatCivilShortDate(first.utcMidnightMs);
  if (first.year !== last.year) {
    return `${startLabel}, ${first.year} – ${formatCivilShortDate(last.utcMidnightMs)}, ${last.year}`;
  }
  const endLabel =
    first.month === last.month ? String(last.day) : formatCivilShortDate(last.utcMidnightMs);
  return `${startLabel} – ${endLabel}, ${last.year}`;
};

/** Seven fixed UTC midnight timestamps for Mon..Sun weekday column headers. */
export const WEEKDAY_HEADER_MS: ReadonlyArray<number> = Array.from(
  { length: 7 },
  (_, index) => utcMidnightOf({ year: 2026, month: 1, day: 5 + index }), // 2026-01-05 is a Monday
);
