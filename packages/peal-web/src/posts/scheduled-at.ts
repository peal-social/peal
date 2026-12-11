import { Option, Schema } from "effect";
import type { When } from "peal-domain-publishing/Schedule/Schedule";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { LocalDate, LocalTime } from "peal-domain-publishing/Schedule/WallClock";

// What the composer's "When" field holds, `YYYY-MM-DDTHH:mm` as
// `<input type="datetime-local">` writes it, read as the model's wall
// clock: numbers it checks itself, so 30 February or 24:00 is no time at
// all. A time the clocks skip or repeat is still one: the model places it.

const written =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})T(?<hour>\d{2}):(?<minute>\d{2})(?::\d{2}(?:\.\d{1,3})?)?$/u;

const decodeDate = Schema.decodeUnknownOption(LocalDate);
const decodeTime = Schema.decodeUnknownOption(LocalTime);
const decodeTimeZone = Schema.decodeUnknownOption(TimeZone);

/** The date and time of day the field names, if it names one. */
export const scheduledAtOf = (
  raw: string,
): Option.Option<{ readonly date: LocalDate; readonly time: LocalTime }> =>
  Option.fromNullishOr(written.exec(raw.trim())?.groups).pipe(
    Option.flatMap(({ day = "", hour = "", minute = "", month = "", year = "" }) =>
      Option.all({
        date: decodeDate({ day: Number(day), month: Number(month), year: Number(year) }),
        time: decodeTime({ hour: Number(hour), minute: Number(minute) }),
      }),
    ),
  );

/** The wall-clock time the field asks for on `timeZone`, if both are ones. */
export const scheduledWhenOf = (raw: string, timeZone: string): Option.Option<When> =>
  Option.all({ at: scheduledAtOf(raw), zone: decodeTimeZone(timeZone) }).pipe(
    Option.map(({ at, zone }): When => ({
      _tag: "WallClock",
      date: at.date,
      time: at.time,
      timeZone: zone,
    })),
  );

/**
 * The time a composer submission sends: now for "publish now", the field's
 * wall clock for "schedule". A schedule whose time cannot be read is none,
 * never now: the composer refuses it instead of publishing.
 */
export const submittedWhenOf = (
  action: "publishNow" | "schedule",
  scheduledAt: string,
  timeZone: string,
): Option.Option<When> =>
  action === "schedule"
    ? scheduledWhenOf(scheduledAt, timeZone)
    : decodeTimeZone(timeZone).pipe(
        Option.orElseSome(() => TimeZone.make("UTC")),
        Option.map((zone): When => ({ _tag: "Now", timeZone: zone })),
      );
