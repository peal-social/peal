import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ClaimedUnits, Meter, Units } from "../Meter.ts";
import { Pricing } from "../Pricing.middleware.ts";
import { AllowanceReached } from "./AllowanceReached.event.ts";
import { LimitReached } from "./LimitReached.rejection.ts";
import { CalendarMonth } from "./Period.id.ts";
import { Counted } from "./Report.ts";
import { SpendCapUsed } from "./SpendCapUsed.event.ts";

/** The period's first usage: its deadlines are armed. */
export class PeriodOpened extends Domain.Event("PeriodOpened", {}) {}

/** A workspace of the customer used `units` of a meter. */
export class UsageClaimed extends Domain.Event("UsageClaimed", {
  workspaceId: WorkspaceId,
  meter: Meter,
  units: ClaimedUnits,
  ...Counted,
}) {}

/** The workspace is billed to `customerId`, not to the customer named: null when to none. Claim again from it. */
export class NotBilledTo extends Domain.Rejection(
  "NotBilledTo",
  { customerId: Schema.NullOr(WorkspaceId) },
  {
    httpApiStatus: 409,
    description: "The workspace is billed to another customer, named here. Claim again from it.",
  },
) {}

/** The month named is not the one now: claim in `month`. */
export class NotCurrentPeriod extends Domain.Rejection(
  "NotCurrentPeriod",
  { month: CalendarMonth },
  { httpApiStatus: 409, description: "Usage is claimed in the current month only, named here." },
) {}

/**
 * Claim units of a meter before spending them, for a workspace, on its
 * customer's book of the current month. Granted within what is included,
 * and for per-social-account pricing past it, up to what bounds it; otherwise
 * refused with LimitReached and nothing is counted. Sent by another model
 * with a command id derived from its own command, so a retried claim
 * counts once; the reply is what it keeps to give the units back. On a
 * server that does not bill, nothing is counted or refused.
 */
export class ClaimUsage extends Domain.Command(
  "ClaimUsage",
  {
    middleware: [Pricing],
    input: {
      workspaceId: WorkspaceId,
      /** The customer that pays for the workspace, as the `Payer` view or a `NotBilledTo` names it. */
      customerId: WorkspaceId,
      /** The current month (UTC), whose book the units count on; for `posts`, the month the post goes out, this one or a later one. */
      month: CalendarMonth,
      meter: Meter,
      units: ClaimedUnits,
    },
    events: [PeriodOpened, UsageClaimed, AllowanceReached, SpendCapUsed],
    rejects: [NotBilledTo, NotCurrentPeriod, LimitReached],
    // `metered` false on a server that does not bill: nothing was counted.
    reply: { metered: Schema.Boolean, used: Units },
  },
  {
    description:
      "Claims units of a meter for a workspace before they are spent, on its customer's book of the current month. Refused with LimitReached past what the customer may use. Send it with a command id derived from your own, and give the units back with ReturnUsage when nothing came of them.",
  },
) {}
