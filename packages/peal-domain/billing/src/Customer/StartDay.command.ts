import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CalendarDay } from "./CalendarDay.ts";

/** What per-social-account pricing bills for a day once its peak rose: `value` more account-days. */
export const AccountDaysReport = Schema.Struct({
  /** `acc:<customer>:<YYYY-MM-DD>:<peak>`: a persisted format, the old server's. */
  identifier: Schema.NonEmptyString,
  providerCustomerId: Schema.NonEmptyString,
  value: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
});
export type AccountDaysReport = typeof AccountDaysReport.Type;

/**
 * The most social accounts the customer held at once on `day` rose to
 * `peak`; `report` is what that bills, null while nothing is billed (no
 * per-social-account pricing, the 31st, or reported already).
 */
export class PeakRaised extends Domain.Event("PeakRaised", {
  day: CalendarDay,
  peak: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  report: Schema.NullOr(AccountDaysReport),
}) {}

/**
 * The deadline at the start of a day, armed by the day before's peak: the
 * social accounts the customer holds count for the new day. With none, the
 * days stop until one is connected again. Never refused.
 */
export class StartDay extends Domain.Command(
  "StartDay",
  {
    input: { customerId: WorkspaceId, day: CalendarDay },
    events: [PeakRaised],
  },
  { description: "Counts the social accounts a customer holds for a new day. Never refused." },
) {}
