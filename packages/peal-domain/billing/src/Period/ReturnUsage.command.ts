import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ClaimedUnits, Meter, Units } from "../Meter.ts";
import { Pricing } from "../Pricing.middleware.ts";
import { CalendarMonth } from "./Period.id.ts";
import { Counted } from "./Report.ts";

/** Units claimed were given back: `units` is what was taken back, never more than was used. */
export class UsageReturned extends Domain.Event("UsageReturned", {
  workspaceId: WorkspaceId,
  meter: Meter,
  units: Units,
  ...Counted,
}) {}

/**
 * Give back units claimed that bought nothing (a reply never sent, a
 * request never run): the undo step of the claimer's saga, always free.
 * They come off the book they were claimed on while it is open, never
 * below zero; a closed book takes nothing back, its charge carried and
 * reported already. What was reported as billed is reported back while per-social-account
 * pricing still bills the customer. Never refused, so a compensation can
 * always run.
 */
export class ReturnUsage extends Domain.Command(
  "ReturnUsage",
  {
    middleware: [Pricing],
    input: {
      workspaceId: WorkspaceId,
      /** The customer and month of the claim, as its command named them. */
      customerId: WorkspaceId,
      month: CalendarMonth,
      meter: Meter,
      units: ClaimedUnits,
    },
    events: [UsageReturned],
  },
  {
    description:
      "Gives back units claimed that bought nothing, on the book they were claimed on, while it is open. Free, never below zero, never refused.",
  },
) {}
