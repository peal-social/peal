import { type CalendarDay, instantOf } from "peal-domain-shared/CalendarDay";
import * as DateTime from "effect/DateTime";

/**
 * How many days a workspace's audit logs are kept: 90, as today's log is
 * (peal-server's retention rule, the data-processing registry's period and
 * the privacy policy's table).
 */
export const auditLogRetentionDays = 90;

/**
 * When a day's book goes: once its last audit log is past its retention, at the
 * start of the day 91 days after it (an audit log of 2026-01-01 23:59 is kept
 * until 2026-04-02 00:00).
 */
export const expiryOf = (day: CalendarDay): DateTime.Utc =>
  DateTime.add(instantOf(day), { days: auditLogRetentionDays + 1 });
