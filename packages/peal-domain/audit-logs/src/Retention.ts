import * as DateTime from "effect/DateTime";
import { type CalendarDay, instantOf } from "peal-domain-shared/CalendarDay";

/**
 * How many days a workspace's audit logs are kept: 90, as today's log is
 * (peal-server's retention rule, the data-processing registry's period and
 * the privacy policy's table).
 */
export const retentionDays = 90;

/**
 * When a day's book goes: once its last audit log is past its retention, at the
 * start of the day 91 days after it (an audit log of 2026-01-01 23:59 is kept
 * until 2026-04-02 00:00).
 */
export const expiryOf = (day: CalendarDay): DateTime.Utc =>
  DateTime.add(instantOf(day), { days: retentionDays + 1 });

/**
 * How many days the staff's audit log keeps an entry: a year, the span the
 * CNIL recommends for logs of what authorised users did (délibération
 * 2021-122), as the former staff log kept them.
 */
export const staffRetentionDays = 365;

/**
 * How many years the staff's audit log keeps a ban, and the lifting of
 * one: five, as the former staff log kept them, since a person may sue
 * over a restriction for five years from the day they learnt of it
 * (art. 2224 of the Code civil), and Peal must then show what it did and
 * why.
 */
export const banRetentionYears = 5;

/**
 * When a book that kept a ban until lifted goes, once the ban was lifted
 * on `liftedOn`: at the start of the day after five years from then. A
 * book that kept several goes after the latest lifting.
 */
export const liftedExpiryOf = (liftedOn: CalendarDay): DateTime.Utc =>
  DateTime.add(instantOf(liftedOn), { years: banRetentionYears, days: 1 });

/**
 * Until when a book that kept a ban lifted on `liftedOn` must stay: the
 * start of the same day five years on. Its deadline fires a day later
 * (`liftedExpiryOf`), so a runner whose clock is behind when it fires still
 * finds it due: a deadline refused is never fired again.
 */
export const liftedKeptUntil = (liftedOn: CalendarDay): DateTime.Utc =>
  DateTime.add(instantOf(liftedOn), { years: banRetentionYears });

/** The staff's actions kept as long as bans are (`StaffBook`). */
export const keptAsBans: ReadonlySet<string> = new Set([
  "accountsStaff.ban",
  "accountsStaff.unban",
]);
