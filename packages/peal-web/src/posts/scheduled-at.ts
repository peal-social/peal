import { DateTime, Option, Schema } from "effect";
import type { When } from "peal-domain-publishing/Schedule/Schedule";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { LocalDate, LocalTime } from "peal-domain-publishing/Schedule/WallClock";
import type { Translator } from "#i18n/translator.ts";
import { queuedSlotFormat } from "#posts/queued-slot.ts";
import { dateKey, instantOf, timeKey, wallClockOf } from "#posts/zoned-time.ts";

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

const lastMinute = "9999-12-31T23:59";

/**
 * The bounds the "When" field offers: from the minute it is on the
 * reader's clock, to the last minute a four-digit year writes. The model
 * still judges the time; these only keep the picker to times it could take.
 */
export const scheduleBoundsOf = (
  now: DateTime.DateTime,
  timeZone: string,
): { readonly max: string; readonly min?: string } =>
  Option.match(wallClockOf(now, timeZone), {
    onNone: () => ({ max: lastMinute }),
    onSome: ({ date, time }) => ({ max: lastMinute, min: `${dateKey(date)}T${timeKey(time)}` }),
  });

/**
 * A wall-clock time as the person reads it back: its date and time on the
 * clock of the zone it was chosen in, with that zone's name.
 */
export const scheduledLabelOf = (when: When, locale: string): Option.Option<string> =>
  when._tag === "WallClock"
    ? instantOf({ date: when.date, time: when.time }, when.timeZone).pipe(
        Option.map((at) =>
          new Intl.DateTimeFormat(locale, queuedSlotFormat(when.timeZone)).format(
            DateTime.toDateUtc(at),
          ),
        ),
      )
    : Option.none();

const awaitingApproval = Schema.decodeUnknownOption(
  Schema.Struct({ reply: Schema.Struct({ status: Schema.Literal("PendingApproval") }) }),
  { onExcessProperty: "ignore" },
);

/** Whether a command's answer says the post now waits for an approval. */
export const awaitsApprovalOf = (answer: unknown): boolean =>
  Option.isSome(awaitingApproval(answer));

/** What the composer just did, as its toast tells it. */
export interface Committed {
  readonly action: "draft" | "publishNow" | "schedule";
  readonly awaitsApproval: boolean;
  readonly scheduledAt: string;
  readonly timeZone: string;
}

/**
 * The toast once the model took the post: a draft saved, a post scheduled
 * for its time on the clock it was scheduled on, one going out now, or one
 * waiting for an approval.
 */
export const committedTitleOf = (tr: Translator, committed: Committed): string => {
  if (committed.action === "draft") {
    return tr.t("Posts.Composer.saved");
  }

  const at =
    committed.action === "schedule"
      ? scheduledWhenOf(committed.scheduledAt, committed.timeZone).pipe(
          Option.flatMap((when) => scheduledLabelOf(when, tr.locale)),
        )
      : Option.none();

  if (committed.awaitsApproval) {
    return Option.match(at, {
      onNone: () => tr.t("Posts.Composer.sentForApprovalNow"),
      onSome: (label) => tr.t("Posts.Composer.sentForApproval", { at: label }),
    });
  }

  return committed.action === "schedule"
    ? tr.t("Posts.Composer.scheduled", {
        at: Option.getOrElse(at, () => committed.scheduledAt),
      })
    : tr.t("Posts.Composer.publishedNow");
};
