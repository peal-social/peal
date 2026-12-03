import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// From packages/peal-server/src/shared/domain/time-zone.ts on main; the
// publishing model keeps its own copy: models share no code but `shared`.

// IANA ids are ASCII names whose every segment starts with a capital letter,
// such as "America/Port-au-Prince" or "Etc/GMT+1". Intl also accepts offsets,
// "+01:00", which are not zones.
const ianaName = /^[A-Z][\w+-]*(?:\/[A-Z][\w+-]*)*$/u;

// Intl matches names whatever their case: an id that resolves to a name
// differing only in case is a misspelling, refused so one zone has one
// spelling. An alias the engine resolves to another name keeps its own.
const isWrittenAsResolved = (id: string, zone: DateTime.TimeZone.Named) =>
  zone.id === id || zone.id.toLowerCase() !== id.toLowerCase();

const isIanaTimeZone = (id: string): boolean =>
  ianaName.test(id) &&
  Option.exists(DateTime.zoneMakeNamed(id), (zone) => isWrittenAsResolved(id, zone));

/**
 * An IANA time zone, such as `Europe/Paris`, kept as written: engines
 * spell aliases differently, so the engine's spelling would change between
 * runtimes.
 */
export const TimeZone = Schema.String.check(
  Schema.makeFilter(isIanaTimeZone, { expected: "an IANA time zone, such as Europe/Paris" }),
).pipe(Schema.brand("TimeZone"));
export type TimeZone = typeof TimeZone.Type;

/** The zone a `TimeZone` names, which its schema has already checked. */
export const zoneOf = (timeZone: TimeZone): DateTime.TimeZone.Named =>
  DateTime.zoneMakeNamedUnsafe(timeZone);
