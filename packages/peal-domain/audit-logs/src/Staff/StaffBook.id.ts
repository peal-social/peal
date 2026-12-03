import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { CalendarDay, instantOf } from "peal-domain-shared/CalendarDay";
import { banRetentionYears, keptAsBans, staffRetentionDays } from "../Retention.ts";

/**
 * One book of the staff's audit log: a UTC day's entries of one retention
 * kind. `YYYY-MM-DD` holds what is kept a year; `YYYY-MM-DD.bans` the bans
 * and their lifting, kept five years. A book goes whole when its kind's
 * retention ends.
 */
export const StaffBook = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}(?:\.bans)?$/u),
).pipe(Schema.brand("StaffBook"));
export type StaffBook = typeof StaffBook.Type;

const bansSuffix = ".bans";

/** The book an entry of `action` answered on `day` is kept in. */
export const staffBookOf = (day: CalendarDay, action: string): StaffBook =>
  StaffBook.make(keptAsBans.has(action) ? `${day}${bansSuffix}` : day);

/** Whether a book holds bans. */
export const holdsBans = (book: StaffBook): boolean => book.endsWith(bansSuffix);

/** The day a book is of. */
export const dayOfBook = (book: StaffBook): CalendarDay => CalendarDay.make(book.slice(0, 10));

/**
 * When a book goes: the start of the day after its kind's retention ends
 * (an entry of 2026-01-01 kept a year goes on 2027-01-02; a ban of that
 * day, on 2031-01-02).
 */
export const staffExpiryOf = (book: StaffBook): DateTime.Utc => {
  const start = instantOf(dayOfBook(book));
  return holdsBans(book)
    ? DateTime.add(start, { years: banRetentionYears, days: 1 })
    : DateTime.add(start, { days: staffRetentionDays + 1 });
};
