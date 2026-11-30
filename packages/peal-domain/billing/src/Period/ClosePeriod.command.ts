import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Cents } from "../Meter.ts";
import { CalendarMonth } from "./Period.id.ts";

/** The month ended: `charge` is what it billed past what was included, carried to the customer. */
export class PeriodClosed extends Domain.Event("PeriodClosed", { charge: Cents }) {}

/**
 * The deadline at the end of a month, armed when its book opens. No claim
 * counts on it afterwards; units may still be given back. Never refused.
 */
export class ClosePeriod extends Domain.Command(
  "ClosePeriod",
  {
    input: { customerId: WorkspaceId, month: CalendarMonth },
    events: [PeriodClosed],
  },
  { description: "Closes a customer's book of a month once the month ended." },
) {}
