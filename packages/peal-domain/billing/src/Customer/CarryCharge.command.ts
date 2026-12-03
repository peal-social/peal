import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Cents } from "../Meter.ts";
import { CalendarMonth } from "../Period/Period.id.ts";

/** A closed period's charge joins what is billed and unpaid. */
export class ChargeCarried extends Domain.Event("ChargeCarried", {
  month: CalendarMonth,
  cents: Cents,
  unpaidAfter: Cents,
}) {}

/**
 * Carry what a closed period billed past what was included onto the
 * customer, while none of its invoices was paid, so the threshold counts
 * the periods before. Sent by `ChargeCarry`; a period carried already, or a
 * customer that paid, records nothing. Never refused.
 */
export class CarryCharge extends Domain.Command(
  "CarryCharge",
  {
    input: { customerId: WorkspaceId, month: CalendarMonth, cents: Cents },
    events: [ChargeCarried],
  },
  {
    description:
      "Carries a closed period's charge onto its customer until a first invoice is paid.",
  },
) {}
