import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readBilling } from "../Grants.ts";
import { Units } from "../Meter.ts";
import { Period } from "../Period/Period.aggregate.ts";
import { CalendarMonth, periodId, periodOf } from "../Period/Period.id.ts";
import { CalendarDay } from "./CalendarDay.ts";
import { Customer } from "./Customer.aggregate.ts";
import { billableDays } from "./Peaks.ts";

const monthOfDay = (day: CalendarDay): CalendarMonth => CalendarMonth.make(day.slice(0, 7));

/**
 * A customer's social accounts over one month (`<customer>.<YYYY-MM>`), as
 * its daily peaks counted them across every workspace it pays for: the
 * most held at once each day, the account-days those peaks make (none on
 * the 31st, as a month bills 30 at most), and the account-days reported to
 * the payment provider, which only per-social-account pricing bills. The
 * price of the account-days is the rate card's ladder; what the provider
 * will invoice is its own to say.
 */
export class AccountDays extends Domain.View(
  "AccountDays",
  {
    from: [Customer],
    key: Period,
    middleware: [Session],
    rejects: [MissingPermission],
    keyOf: {
      PeakRaised: ({ event, source }) => Period.ref(periodId(source.id, monthOfDay(event.day))),
    },
    state: Schema.Struct({
      /** The day's peak, by day (UTC). */
      peaks: Schema.Record(CalendarDay, Units),
      /** What the peaks make, the 31st left out. */
      accountDays: Units,
      /** What was reported to the payment provider. */
      billed: Units,
    }),
    initial: { peaks: {}, accountDays: 0, billed: 0 },
    evolve: {
      PeakRaised: (v, e) => {
        const before = v.peaks[e.day] ?? 0;
        const peak = Math.max(before, e.peak);
        return {
          peaks: { ...v.peaks, [e.day]: peak },
          accountDays: v.accountDays - billableDays(e.day, before) + billableDays(e.day, peak),
          billed: v.billed + (e.report?.value ?? 0),
        };
      },
    },
  },
  {
    description:
      "The customer's social accounts over one month (`<customer>.<YYYY-MM>`): each day's peak across the workspaces it pays for, the account-days they make (the 31st left out) and the account-days reported to the payment provider. Needs billing:read in the workspace that pays.",
  },
) {}

/** A member of the paying workspace with billing:read. */
export const AccountDaysLive = AccountDays.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(readBilling, periodOf(request.key.id).customerId);
    }),
  ),
);
