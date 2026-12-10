import * as DateTime from "effect/DateTime";
import { type CalendarDay, startOfDay } from "./CalendarDay.ts";
import type { CustomerState } from "./CustomerState.ts";
import { entitlementOf } from "./Entitlements.ts";
import { PeakRaised } from "./StartDay.command.ts";

/**
 * The account-days a day bills at its peak: the peak, but nothing on the
 * 31st, so a month never bills more than 30 days (the rate card prices an
 * account-day at a thirtieth of a month).
 */
export const billableDays = (day: CalendarDay, peak: number): number =>
  DateTime.getPartUtc(startOfDay(day), "day") === 31 ? 0 : peak;

/**
 * The day's peak raised to `held`, if that raises it or bills what was not
 * billed yet: a peak only rises, and what it bills is reported once, under
 * `acc:<customer>:<day>:<peak>`, while per-social-account pricing bills the
 * customer. Undefined when nothing changes.
 */
export const peakOf = (
  s: CustomerState,
  customerId: string,
  day: CalendarDay,
  held: number,
): PeakRaised | undefined => {
  const today = s.today !== null && s.today.day === day ? s.today : { day, peak: 0, reported: 0 };
  const peak = Math.max(today.peak, held);
  if (peak <= 0) return undefined;
  const { billedAs } = entitlementOf(s);
  const billed = billedAs !== undefined && s.limitOverride !== true;
  const value = !billed ? 0 : billableDays(day, peak) - today.reported;
  if (peak === today.peak && value <= 0) return undefined;
  return PeakRaised.make({
    day,
    peak,
    report:
      !billed || value <= 0
        ? null
        : { identifier: `acc:${customerId}:${day}:${peak}`, providerCustomerId: billedAs, value },
  });
};
