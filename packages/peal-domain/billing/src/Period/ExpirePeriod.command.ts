import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { CalendarMonth } from "./Period.id.ts";

/** The book is past its retention: it is removed next. */
export class PeriodExpired extends Domain.Event("PeriodExpired", {}) {}

/**
 * The deadline of a book's retention, armed when it opens: 400 days after
 * its month ends, as usage was kept. Never refused.
 */
export class ExpirePeriod extends Domain.Command(
  "ExpirePeriod",
  {
    input: { customerId: WorkspaceId, month: CalendarMonth },
    events: [PeriodExpired],
  },
  { description: "Marks a customer's book of a month as past its retention, so it is removed." },
) {}
