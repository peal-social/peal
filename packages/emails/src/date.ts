import * as DateTime from "effect/DateTime";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const twoDigits = (value: number): string => String(value).padStart(2, "0");

/** `December 23, 2026, 12:00 UTC`. Written by hand, so it reads the same on every engine. */
export const formatMailDate = (dateTime: DateTime.DateTime): string => {
  const { day, hour, minute, month, year } = DateTime.toPartsUtc(dateTime);

  return `${MONTH_NAMES[month - 1] ?? ""} ${String(day)}, ${String(year)}, ${twoDigits(hour)}:${twoDigits(minute)} UTC`;
};
