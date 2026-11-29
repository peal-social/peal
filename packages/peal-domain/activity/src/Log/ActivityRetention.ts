import { type CalendarDay, instantOf } from "peal-kernel/CalendarDay";
import * as DateTime from "effect/DateTime";

/**
 * How many days a workspace's log keeps an entry: 90 (today's
 * `activity/domain/activity-retention.ts`, the data-processing registry's
 * `activityLog` period and the privacy policy's table).
 */
export const activityRetentionDays = 90;

/**
 * When a day's book goes: once its last entry is past its retention, at the
 * start of the day 91 days after it (an entry of 2026-01-01 23:59 is kept
 * until 2026-04-02 00:00).
 */
export const expiryOf = (day: CalendarDay): DateTime.Utc =>
  DateTime.add(instantOf(day), { days: activityRetentionDays + 1 });
