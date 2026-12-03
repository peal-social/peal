import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { Amount } from "../Money.ts";
import { type TimeZone, zoneOf } from "../TimeZone.ts";

/**
 * A boost's budget, in the account's currency: one amount for each day of
 * the run (`Daily`), or one for the whole run (`Lifetime`), the words the
 * networks and three of three APIs compared use.
 */
export const Budget = Schema.Union([
  Schema.TaggedStruct("Daily", { amount: Amount }),
  Schema.TaggedStruct("Lifetime", { amount: Amount }),
]);
export type Budget = typeof Budget.Type;

/**
 * The share over a daily budget the network may spend on one day. Meta's
 * "About daily budgets" page: up to 75% over a daily budget on one day, and
 * never more than 175% of it for a day ending at midnight. Peal turns ad set
 * budget sharing off, which would allow more.
 */
export const dailyOverspendPercent = 75;

/**
 * The most a daily budget costs in one calendar week, Sunday to Saturday,
 * in days of it: the same page's "7 times your daily budget".
 */
export const weeklySpendLimitDays = 7;

// The day an instant falls on in the zone, as days since the epoch.
const dayNumberOf = (instant: DateTime.Utc, timeZone: TimeZone): number => {
  const { day, month, year } = DateTime.toParts(DateTime.setZone(instant, zoneOf(timeZone)));
  return Math.round(DateTime.toEpochMillis(DateTime.makeUnsafe({ day, month, year })) / 86_400_000);
};

/** The calendar days of the zone a run touches, both ends included: 23:00 to 01:00 touches two. */
export const calendarDays = (from: DateTime.Utc, to: DateTime.Utc, timeZone: TimeZone): number =>
  Math.max(1, dayNumberOf(to, timeZone) - dayNumberOf(from, timeZone) + 1);

// How many of the run's days fall in each week, Sunday to Saturday.
const daysByWeek = (
  from: DateTime.Utc,
  to: DateTime.Utc,
  timeZone: TimeZone,
): ReadonlyArray<number> => {
  const first = dayNumberOf(from, timeZone);
  const last = Math.max(first, dayNumberOf(to, timeZone));
  const weeks = new Map<number, number>();
  // Day 0, 1 January 1970, was a Thursday.
  for (let day = first; day <= last; day += 1) {
    const week = Math.floor((day + 4) / 7);
    weeks.set(week, (weeks.get(week) ?? 0) + 1);
  }
  return [...weeks.values()];
};

/**
 * The most a budget can cost over a run, in minor units: what is counted
 * against the ceiling before the first request leaves. A lifetime budget is
 * its amount. A daily budget is, for each week the run touches, 175% of the
 * budget for each day it touches there and never more than 7 days' worth,
 * rounded up.
 */
export const commitmentOf = (
  budget: Budget,
  from: DateTime.Utc,
  to: DateTime.Utc,
  timeZone: TimeZone,
): number => {
  if (budget._tag === "Lifetime") return budget.amount;
  const percent = daysByWeek(from, to, timeZone).reduce(
    (sum, days) => sum + Math.min(days * (100 + dailyOverspendPercent), weeklySpendLimitDays * 100),
    0,
  );
  return Math.ceil((budget.amount * percent) / 100);
};
