import { TimeZone } from "@peal/shared/TimeZone";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
type WeekdayShort = (typeof WEEKDAY_NAMES)[number];

const MONTH_SHORT_ABBRS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const COMMON_TIMEZONES: readonly string[] = [
  "America/New_York",
  "America/Los_Angeles",
  "America/Chicago",
  "Europe/London",
  "Europe/Paris",
  "Asia/Tokyo",
  "UTC",
];

const LOCAL_DATETIME_REGEX = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/u;
const DATE_KEY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/u;
const CLOCK_TIME_REGEX = /^(\d{1,2}):(\d{2})$/u;

const pad2 = (value: number): string => String(value).padStart(2, "0");

const pad4 = (value: number): string => String(value).padStart(4, "0");

export const daysInCalendarMonth = (year: number, monthOneBased: number): number => {
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const lengths = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

  return lengths[monthOneBased - 1] ?? 31;
};

/** A calendar day. January is month 1. */
interface CalendarDateParts {
  readonly day: number;
  readonly month: number;
  readonly year: number;
}

export const formatDateKey = ({ day, month, year }: CalendarDateParts): string =>
  `${pad4(year)}-${pad2(month)}-${pad2(day)}`;

export const addCalendarDays = (
  { day, month, year }: CalendarDateParts,
  deltaDays: number,
): CalendarDateParts => {
  const base = DateTime.makeUnsafe({
    day,
    hour: 12,
    minute: 0,
    month,
    second: 0,
    year,
  });
  const shifted = DateTime.add(base, { days: deltaDays });
  const parts = DateTime.toPartsUtc(shifted);

  return { day: parts.day, month: parts.month, year: parts.year };
};

export const resolveTimeZoneName = (timeZone: string | null | undefined): string => {
  const trimmed = timeZone?.trim() ?? "";
  if (trimmed.length === 0) {
    return "UTC";
  }

  return Option.isSome(DateTime.zoneMakeNamed(trimmed)) ? trimmed : "UTC";
};

const resolveNamedZone = (timeZone: string | null | undefined): DateTime.TimeZone.Named => {
  const trimmed = timeZone?.trim() ?? "";
  if (trimmed.length > 0) {
    const parsed = DateTime.zoneMakeNamed(trimmed);
    if (Option.isSome(parsed)) {
      return parsed.value;
    }
  }

  return DateTime.zoneMakeNamedUnsafe("UTC");
};

export const parseUtcDateTime = (
  utcOrIso: DateTime.Utc | string | null | undefined,
): DateTime.Utc | null => {
  if (utcOrIso === null || utcOrIso === undefined) {
    return null;
  }

  if (!Predicate.isString(utcOrIso)) {
    return utcOrIso;
  }

  const trimmed = utcOrIso.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const parsed = DateTime.make(trimmed);
  if (Option.isNone(parsed)) {
    return null;
  }

  return DateTime.toUtc(parsed.value);
};

const zonedPartsOfUtc = (
  utc: DateTime.Utc,
  timeZone: string,
): DateTime.DateTime.PartsWithWeekday => {
  const zoned = DateTime.makeZoned(utc, { timeZone: resolveNamedZone(timeZone) });

  return Option.isSome(zoned) ? DateTime.toParts(zoned.value) : DateTime.toPartsUtc(utc);
};

export const zonedPartsOfEpochMs = (
  epochMs: number,
  timeZone: string,
): DateTime.DateTime.PartsWithWeekday => zonedPartsOfUtc(DateTime.makeUnsafe(epochMs), timeZone);

/**
 * Converts a wall-clock HTML `datetime-local` string (`YYYY-MM-DDTHH:mm` or `YYYY-MM-DDTHH:mm:ss`)
 * interpreted in the given IANA workspace time zone into an exact `DateTime.Utc` instant,
 * resolving DST gaps and overlaps with Temporal-compatible disambiguation.
 */
export const parseLocalDateTimeInput = (value: string, timeZone: string): DateTime.Utc | null => {
  const match = LOCAL_DATETIME_REGEX.exec(value.trim());
  if (match === null) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] !== undefined ? Number(match[6]) : 0;

  if (
    year < 1970 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInCalendarMonth(year, month) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return null;
  }

  const zoned = DateTime.makeZoned(
    {
      day,
      hour,
      millisecond: 0,
      minute,
      month,
      second,
      year,
    },
    {
      adjustForTimeZone: true,
      disambiguation: "compatible",
      timeZone: resolveNamedZone(timeZone),
    },
  );

  return Option.isSome(zoned) ? DateTime.toUtc(zoned.value) : null;
};

export const localDateTimeInputToIsoUtc = (value: string, timeZone: string): string | null => {
  const utc = parseLocalDateTimeInput(value, timeZone);

  return utc !== null ? DateTime.formatIso(utc) : null;
};

export const utcToLocalDateTimeInput = (
  utcOrIso: DateTime.Utc | string | null | undefined,
  timeZone: string,
): string => {
  const utc = parseUtcDateTime(utcOrIso);
  if (utc === null) {
    return "";
  }

  const parts = zonedPartsOfUtc(utc, timeZone);

  return `${pad4(parts.year)}-${pad2(parts.month)}-${pad2(parts.day)}T${pad2(parts.hour)}:${pad2(parts.minute)}`;
};

export const formatDateTimeInZone = (
  utcOrIso: DateTime.Utc | string | null | undefined,
  timeZone: string,
  fallback = "Draft",
): string => {
  const utc = parseUtcDateTime(utcOrIso);
  if (utc === null) {
    return fallback;
  }

  const parts = zonedPartsOfUtc(utc, timeZone);
  const weekday = WEEKDAY_NAMES[parts.weekDay] ?? "Mon";
  const month = MONTH_SHORT_ABBRS[parts.month - 1] ?? "Jan";

  return `${weekday}, ${month} ${String(parts.day)} · ${pad2(parts.hour)}:${pad2(parts.minute)}`;
};

/** A day as in "Dec 24, 2026", or nothing when there is no date. */
export const formatDayInZone = (
  utcOrIso: DateTime.Utc | string | null | undefined,
  timeZone: string,
): string => {
  const utc = parseUtcDateTime(utcOrIso);
  if (utc === null) {
    return "";
  }

  const { day, month, year } = zonedPartsOfUtc(utc, timeZone);

  return `${MONTH_SHORT_ABBRS[month - 1] ?? "Jan"} ${String(day)}, ${String(year)}`;
};

export const dayOfWeekInZone = (
  utcOrIso: DateTime.Utc | string | null | undefined,
  timeZone: string,
  fallback: WeekdayShort = "Mon",
): WeekdayShort => {
  const utc = parseUtcDateTime(utcOrIso);
  if (utc === null) {
    return fallback;
  }

  const parts = zonedPartsOfUtc(utc, timeZone);

  return WEEKDAY_NAMES[parts.weekDay] ?? fallback;
};

const MAX_DATE_CACHE_ENTRIES = 20_000;
const epochMsByIsoCache = new Map<string, number | null>();
const localDateKeyCache = new Map<string, string | null>();

export const localDateKeyInZone = (
  utcOrIso: DateTime.Utc | string | null | undefined,
  timeZone: string,
): string | null => {
  if (utcOrIso === null || utcOrIso === undefined) {
    return null;
  }

  if (Predicate.isString(utcOrIso)) {
    const cacheKey = `${timeZone}\0${utcOrIso}`;
    const cached = localDateKeyCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }

    const utc = parseUtcDateTime(utcOrIso);
    const key =
      utc !== null
        ? (() => {
            const parts = zonedPartsOfUtc(utc, timeZone);

            return formatDateKey(parts);
          })()
        : null;

    if (localDateKeyCache.size >= MAX_DATE_CACHE_ENTRIES) {
      localDateKeyCache.clear();
    }
    localDateKeyCache.set(cacheKey, key);

    return key;
  }

  const parts = zonedPartsOfUtc(utcOrIso, timeZone);

  return formatDateKey(parts);
};

export const scheduledEpochMsOf = (
  utcOrIso: DateTime.Utc | string | null | undefined,
): number | null => {
  if (utcOrIso === null || utcOrIso === undefined) {
    return null;
  }

  if (Predicate.isString(utcOrIso)) {
    const cached = epochMsByIsoCache.get(utcOrIso);
    if (cached !== undefined) {
      return cached;
    }

    const utc = parseUtcDateTime(utcOrIso);
    const epochMs = utc !== null ? DateTime.toEpochMillis(utc) : null;
    if (epochMsByIsoCache.size >= MAX_DATE_CACHE_ENTRIES) {
      epochMsByIsoCache.clear();
    }
    epochMsByIsoCache.set(utcOrIso, epochMs);

    return epochMs;
  }

  return DateTime.toEpochMillis(utcOrIso);
};

interface WeeklySlot {
  readonly dayOfWeek: number;
  readonly time: string;
}

const QUEUE_LOOKAHEAD_DAYS = 56;

/** First future weekly slot, in `timeZone`, that no already scheduled post occupies. */
export const nextOpenQueueSlot = (
  slots: readonly WeeklySlot[],
  timeZone: string,
  takenAt: readonly (string | null | undefined)[],
  nowMs: number,
): string | null => {
  const taken = new Set(takenAt.map((value) => scheduledEpochMsOf(value)));
  const today = zonedPartsOfEpochMs(nowMs, timeZone);
  const ordered = slots.toSorted((left, right) => left.time.localeCompare(right.time));

  for (let offset = 0; offset < QUEUE_LOOKAHEAD_DAYS; offset += 1) {
    const date = addCalendarDays(today, offset);
    const weekday = (today.weekDay + offset) % 7;
    for (const slot of ordered) {
      if (slot.dayOfWeek !== weekday) {
        continue;
      }

      const localInput = `${formatDateKey(date)}T${slot.time}`;
      const epochMs = scheduledEpochMsOf(parseLocalDateTimeInput(localInput, timeZone));
      if (epochMs !== null && epochMs > nowMs + 60_000 && !taken.has(epochMs)) {
        return localInput;
      }
    }
  }

  return null;
};

interface ResolvedScheduleDraft {
  readonly dayOfWeek: WeekdayShort;
  readonly scheduledAt: string;
  readonly scheduledAtLabel: string;
  readonly scheduledAtLocal: string;
}

export const defaultFutureScheduleInZone = (
  timeZone: string,
  nowMs?: number,
): ResolvedScheduleDraft => {
  const resolvedNow = nowMs ?? Effect.runSync(Clock.currentTimeMillis);
  const todayParts = zonedPartsOfEpochMs(resolvedNow, timeZone);
  const tomorrow = addCalendarDays(todayParts, 1);
  const localInput = `${formatDateKey(tomorrow)}T10:00`;
  const utc =
    parseLocalDateTimeInput(localInput, timeZone) ??
    DateTime.makeUnsafe(resolvedNow + 24 * 60 * 60 * 1000);
  const isoUtc = DateTime.formatIso(utc);

  return {
    dayOfWeek: dayOfWeekInZone(utc, timeZone),
    scheduledAt: isoUtc,
    scheduledAtLabel: formatDateTimeInZone(utc, timeZone),
    scheduledAtLocal: utcToLocalDateTimeInput(utc, timeZone),
  };
};

const parseCalendarDateKey = (dateKey: string): CalendarDateParts | null => {
  const match = DATE_KEY_REGEX.exec(dateKey.trim());
  if (match === null) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInCalendarMonth(year, month)) {
    return null;
  }

  return { day, month, year };
};

const defaultLocalInputForDate = (
  date: CalendarDateParts,
  resolvedNow: number,
  timeZone: string,
): string => {
  const key = formatDateKey(date);
  const tenAmInput = `${key}T10:00`;
  const todayParts = zonedPartsOfEpochMs(resolvedNow, timeZone);
  const isToday =
    todayParts.year === date.year && todayParts.month === date.month && todayParts.day === date.day;
  if (!isToday) {
    return tenAmInput;
  }

  const tenAmUtc = parseLocalDateTimeInput(tenAmInput, timeZone);
  if (tenAmUtc !== null && DateTime.toEpochMillis(tenAmUtc) > resolvedNow) {
    return tenAmInput;
  }

  const nextHour = Math.min(23, todayParts.hour + 1);
  const nextMinute = todayParts.hour < 23 ? 0 : 59;

  return `${key}T${pad2(nextHour)}:${pad2(nextMinute)}`;
};

export const scheduleForDateInZone = (
  dateKey: string,
  { nowMs, timeZone }: { readonly nowMs?: number | undefined; readonly timeZone: string },
): ResolvedScheduleDraft => {
  const date = parseCalendarDateKey(dateKey);
  if (date === null) {
    return defaultFutureScheduleInZone(timeZone, nowMs);
  }

  const resolvedNow = nowMs ?? Effect.runSync(Clock.currentTimeMillis);
  const localInput = defaultLocalInputForDate(date, resolvedNow, timeZone);
  const utc = parseLocalDateTimeInput(localInput, timeZone);
  if (utc === null) {
    return defaultFutureScheduleInZone(timeZone, nowMs);
  }

  return {
    dayOfWeek: dayOfWeekInZone(utc, timeZone),
    scheduledAt: DateTime.formatIso(utc),
    scheduledAtLabel: formatDateTimeInZone(utc, timeZone),
    scheduledAtLocal: utcToLocalDateTimeInput(utc, timeZone),
  };
};

type ScheduleValidationResult =
  | { readonly isoUtc: string; readonly ok: true; readonly utc: DateTime.Utc }
  | { readonly message: string; readonly ok: false };

export const validateScheduleForPublish = (input: {
  readonly nowMs?: number | undefined;
  readonly scheduledAt?: string | null | undefined;
  readonly scheduledAtLocal?: string | undefined;
  readonly timeZone: string;
}): ScheduleValidationResult => {
  let utc: DateTime.Utc | null = null;
  if (input.scheduledAtLocal !== undefined) {
    if (input.scheduledAtLocal.trim().length === 0) {
      return { message: "Choose a date and time to schedule.", ok: false };
    }
    utc = parseLocalDateTimeInput(input.scheduledAtLocal, input.timeZone);
  } else {
    utc = parseUtcDateTime(input.scheduledAt);
  }

  if (utc === null) {
    return { message: "Choose a valid date and time to schedule.", ok: false };
  }

  const resolvedNow = input.nowMs ?? Effect.runSync(Clock.currentTimeMillis);
  if (DateTime.toEpochMillis(utc) <= resolvedNow) {
    return { message: "Pick a time in the future.", ok: false };
  }

  return { isoUtc: DateTime.formatIso(utc), ok: true, utc };
};

interface ClockHourMinute {
  readonly hour: number;
  readonly minute: number;
}

export const parseClockHourMinute = (time: string): ClockHourMinute => {
  const match = CLOCK_TIME_REGEX.exec(time.trim());
  if (match === null) {
    return { hour: 9, minute: 0 };
  }

  return {
    hour: Math.min(23, Math.max(0, Number(match[1]))),
    minute: Math.min(59, Math.max(0, Number(match[2]))),
  };
};

let cachedSupportedTimeZones: readonly string[] | null = null;

const getSupportedIanaTimeZones = (): readonly string[] => {
  if (cachedSupportedTimeZones !== null) {
    return cachedSupportedTimeZones;
  }

  let runtimeZones: readonly string[] = [];
  if (Predicate.isFunction(Intl.supportedValuesOf)) {
    try {
      runtimeZones = Intl.supportedValuesOf("timeZone");
    } catch {
      runtimeZones = [];
    }
  }

  const ordered = new Set<string>(COMMON_TIMEZONES);
  for (const tz of runtimeZones) {
    if (tz.length > 0) {
      ordered.add(tz);
    }
  }
  ordered.add("UTC");
  cachedSupportedTimeZones = [...ordered];

  return cachedSupportedTimeZones;
};

/** The time zone a new workspace starts in: the one this device is set to, or UTC. */
export const deviceTimeZone = (
  reported: string = new Intl.DateTimeFormat().resolvedOptions().timeZone,
): string => (Schema.is(TimeZone)(reported) ? reported : "UTC");

/**
 * Returns the full IANA time zone list for the workspace timezone `<select>`,
 * guaranteeing that any stored or draft timezone value is always selectable.
 */
export const supportedTimeZonesForSelect = (
  extraTimeZones: readonly (string | null | undefined)[] = [],
): readonly string[] => {
  const base = getSupportedIanaTimeZones();
  const missing: string[] = [];
  for (const raw of extraTimeZones) {
    const trimmed = raw?.trim() ?? "";
    if (trimmed.length > 0 && !base.includes(trimmed) && !missing.includes(trimmed)) {
      missing.push(trimmed);
    }
  }

  return Array.match(missing, { onEmpty: () => base, onNonEmpty: () => [...missing, ...base] });
};
