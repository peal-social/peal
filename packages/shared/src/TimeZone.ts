import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// IANA ids are ASCII names whose every segment starts with a capital letter,
// such as "America/New_York" or "Etc/GMT+1". Intl also accepts offsets like
// "+01:00", which are not named zones.
const ianaName = /^[A-Z][\w+-]*(?:\/[A-Z][\w+-]*)*$/u;

const validTimeZoneCache = new Set<string>();
const invalidTimeZoneCache = new Set<string>();
const MAX_NEGATIVE_TZ_CACHE = 512;
const namedZoneCache = new Map<string, DateTime.TimeZone.Named>();

// Reject case-only misspellings while keeping canonical aliases as written so
// runtime differences do not alter persisted zone spellings.
const isWrittenAsResolved = (id: string, zone: DateTime.TimeZone.Named): boolean =>
  zone.id === id || zone.id.toLowerCase() !== id.toLowerCase();

const isIanaTimeZone = (id: string): boolean => {
  if (validTimeZoneCache.has(id)) {
    return true;
  }

  if (invalidTimeZoneCache.has(id)) {
    return false;
  }

  if (!ianaName.test(id)) {
    return false;
  }

  const maybeZone = DateTime.zoneMakeNamed(id);
  const valid = Option.isSome(maybeZone) && isWrittenAsResolved(id, maybeZone.value);

  if (valid) {
    validTimeZoneCache.add(id);
    namedZoneCache.set(id, maybeZone.value);
  } else {
    if (invalidTimeZoneCache.size >= MAX_NEGATIVE_TZ_CACHE) {
      invalidTimeZoneCache.clear();
    }
    invalidTimeZoneCache.add(id);
  }

  return valid;
};

/** An IANA time zone identifier, such as `America/New_York`, kept as written. */
export const TimeZone = Schema.String.check(
  Schema.makeFilter(isIanaTimeZone, { expected: "an IANA time zone, such as America/New_York" }),
).pipe(Schema.brand("TimeZone"));
export type TimeZone = typeof TimeZone.Type;

/** Resolves a validated `TimeZone` into an Effect `DateTime.TimeZone.Named`. */
export const zoneOf = (timeZone: TimeZone): DateTime.TimeZone.Named => {
  const cached = namedZoneCache.get(timeZone);

  if (cached !== undefined) {
    return cached;
  }

  const zone = DateTime.zoneMakeNamedUnsafe(timeZone);
  namedZoneCache.set(timeZone, zone);

  return zone;
};
