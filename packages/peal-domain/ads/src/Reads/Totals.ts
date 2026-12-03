import * as Schema from "effect/Schema";
import { Amount } from "../Money.ts";
import type { InsightDay } from "./Insights.ts";

/** A day of an account's calendar, `YYYY-MM-DD`. */
export const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u));
export type Day = typeof Day.Type;

/**
 * What some days of some objects add up to: what was spent (minor units of
 * the account's currency), shown and clicked, and the results the network
 * counted, null where no day gave any. Reach is left out: people reached
 * on two days, or by two ads, are not two people.
 */
export const InsightTotals = Schema.Struct({
  spend: Amount,
  impressions: Schema.Int,
  clicks: Schema.Int,
  results: Schema.NullOr(Schema.Int),
});
export type InsightTotals = typeof InsightTotals.Type;

/** One day's totals across the objects read. */
export const DayTotals = Schema.Struct({ day: Day, ...InsightTotals.fields });
export type DayTotals = typeof DayTotals.Type;

export const noTotals: InsightTotals = { spend: 0, impressions: 0, clicks: 0, results: null };

/** Adds one day's numbers to totals. */
const plus = (totals: InsightTotals, day: InsightDay): InsightTotals => ({
  spend: totals.spend + day.spend,
  impressions: totals.impressions + day.impressions,
  clicks: totals.clicks + day.clicks,
  results: day.results === null ? totals.results : (totals.results ?? 0) + day.results,
});

/** The totals of the days given. */
export const totalsOf = (days: ReadonlyArray<InsightDay>): InsightTotals =>
  days.reduce(plus, noTotals);

/** The totals of each day, oldest first. */
export const byDay = (days: ReadonlyArray<InsightDay>): ReadonlyArray<DayTotals> => {
  const totals = new Map<string, InsightTotals>();
  for (const each of days) totals.set(each.day, plus(totals.get(each.day) ?? noTotals, each));
  return [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, sum]) => ({ day, ...sum }));
};

/** The most days a read of insights covers: the thirteen months and a month they are kept. */
export const maxRangeDays = 396;

/** Days from `since` to `until`, both included. */
export const daysBetween = (since: Day, until: Day): number =>
  Math.round((Date.parse(`${until}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86_400_000) +
  1;
