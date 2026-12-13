import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** A calendar month (UTC) as `YYYY-MM`: the billing period of every meter. */
export const CalendarMonth = Schema.String.check(
  Schema.isPattern(/^\d{4}-(?:0[1-9]|1[0-2])$/u),
).pipe(Schema.brand("CalendarMonth"));
export type CalendarMonth = typeof CalendarMonth.Type;

/** The month (UTC) an instant falls in. */
export const monthOf = (instant: DateTime.Utc): CalendarMonth =>
  CalendarMonth.make(DateTime.formatIsoDateUtc(instant).slice(0, 7));

/** A month's first instant (UTC). */
export const startOf = (month: CalendarMonth): DateTime.Utc =>
  DateTime.makeUnsafe(`${month}-01T00:00:00Z`);

/** When a month's usage counts from zero again: the first instant of the next. */
export const endOf = (month: CalendarMonth): DateTime.Utc =>
  DateTime.add(startOf(month), { months: 1 });

/** One customer's book for one period: `${customerId}.${YYYY-MM}`. */
export const PeriodId = Schema.String.pipe(Schema.brand("PeriodId"));
export type PeriodId = typeof PeriodId.Type;

export const periodId = (customerId: WorkspaceId, month: CalendarMonth): PeriodId =>
  PeriodId.make(`${customerId}.${month}`);

export interface PeriodParts {
  readonly customerId: WorkspaceId;
  readonly month: CalendarMonth;
}

/** The customer and the month a book is for. A month holds no `.`, so the last one splits them. */
export const periodOf = (id: string): PeriodParts => {
  const split = id.lastIndexOf(".");
  return {
    customerId: WorkspaceId.make(id.slice(0, split)),
    month: CalendarMonth.make(id.slice(split + 1)),
  };
};
