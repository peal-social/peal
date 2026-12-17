import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// IANA ids are ASCII names whose every segment starts with a capital letter,
// such as "America/New_York" or "Etc/GMT+1". Intl also accepts offsets like
// "+01:00", which are not named zones.
const ianaName = /^[A-Z][\w+-]*(?:\/[A-Z][\w+-]*)*$/u;

// Reject case-only misspellings while keeping canonical aliases as written so
// runtime differences do not alter persisted zone spellings.
const isWrittenAsResolved = (id: string, zone: DateTime.TimeZone.Named): boolean =>
  zone.id === id || zone.id.toLowerCase() !== id.toLowerCase();

const isIanaTimeZone = (id: string): boolean =>
  ianaName.test(id) &&
  Option.exists(DateTime.zoneMakeNamed(id), (zone) => isWrittenAsResolved(id, zone));

/** An IANA time zone identifier, such as `America/New_York`, kept as written. */
export const TimeZone = Schema.String.check(
  Schema.makeFilter(isIanaTimeZone, { expected: "an IANA time zone, such as America/New_York" }),
).pipe(Schema.brand("TimeZone"));
export type TimeZone = typeof TimeZone.Type;

/** Resolves a validated `TimeZone` into an Effect `DateTime.TimeZone.Named`. */
export const zoneOf = (timeZone: TimeZone): DateTime.TimeZone.Named =>
  DateTime.zoneMakeNamedUnsafe(timeZone);
