// Peal schedules a post at an instant, or at a time on a time zone's clock,
// which it turns into an instant itself, daylight saving included. n8n's date
// pickers give a time without an offset, which is a time on the clock;
// expressions may give a full ISO 8601 string with one, which is an instant.

// An offset counts only after a time, so the end of `12-01-2026` is not one.
const offsetSuffix =
  /[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:[zZ]|[+-]\d{2}(?::?\d{2})?)$/u;

const wallClock =
  /^(?<date>\d{4}-\d{2}-\d{2})(?:[T ](?<hour>\d{2}):(?<minute>\d{2})(?::\d{2}(?:\.\d{1,9})?)?)?$/u;

/** Whether the runtime knows `timeZone` as an IANA time zone. */
export const isTimeZone = (timeZone: string): boolean => {
  if (timeZone.trim().length === 0) {
    return false;
  }

  try {
    return (
      Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone
        .length > 0
    );
  } catch {
    return false;
  }
};

/** Whether `date` (YYYY-MM-DD) is a day of the calendar. */
const isDay = (date: string): boolean => {
  const day = new Date(`${date}T00:00:00Z`);

  return (
    !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === date
  );
};

/** A moment as Peal schedules it: an instant, or a time on a clock. */
export type Moment =
  | { readonly at: string; readonly type: "instant" }
  | {
      readonly date: string;
      readonly time: string;
      readonly type: "wallClock";
    };

/**
 * Reads what a date field holds. A string with an offset (`Z`, `+02:00`) is
 * that instant. A date and time without one is a time on the clock, to the
 * minute, which Peal reads in the post's time zone. Anything else is nothing.
 */
export const readMoment = (value: string): Moment | undefined => {
  const text = value.trim();

  if (offsetSuffix.test(text)) {
    const instant = Date.parse(text);

    return Number.isNaN(instant)
      ? undefined
      : { at: new Date(instant).toISOString(), type: "instant" };
  }

  const groups = wallClock.exec(text)?.groups;
  const date = groups?.date;
  const hour = groups?.hour ?? "00";
  const minute = groups?.minute ?? "00";

  return date === undefined ||
    !isDay(date) ||
    Number(hour) > 23 ||
    Number(minute) > 59
    ? undefined
    : { date, time: `${hour}:${minute}`, type: "wallClock" };
};

/**
 * The day (YYYY-MM-DD) of a date: the day of an instant in UTC, as Peal counts
 * its days, or the day a time on the clock is written on.
 */
export const dayOf = (value: string): string | undefined => {
  const moment = readMoment(value);

  if (moment === undefined) {
    return undefined;
  }

  return moment.type === "instant" ? moment.at.slice(0, 10) : moment.date;
};
