import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ClaimedUnits, Meter, Units } from "../Meter.ts";
import { Pricing } from "../Pricing.middleware.ts";
import { CalendarMonth } from "./Period.id.ts";
import { Counted } from "./Report.ts";

/** Units of a request that failed once the provider had it were taken back for free. */
export class UsageForgiven extends Domain.Event("UsageForgiven", {
  workspaceId: WorkspaceId,
  meter: Meter,
  units: Units,
  forgivenAfter: Units,
  ...Counted,
}) {}

/**
 * Take back units of a request that failed or was interrupted once the
 * provider had it: free while what was forgiven this period stays within
 * what is included; past that they count, and nothing is recorded, so
 * failures cannot buy an unbounded number of generations. Never refused.
 */
export class ForgiveUsage extends Domain.Command(
  "ForgiveUsage",
  {
    middleware: [Pricing],
    input: {
      workspaceId: WorkspaceId,
      customerId: WorkspaceId,
      month: CalendarMonth,
      meter: Meter,
      units: ClaimedUnits,
    },
    events: [UsageForgiven],
  },
  {
    description:
      "Takes back units of a request that failed once the provider had it, free up to what the meter includes each period. Never refused.",
  },
) {}
