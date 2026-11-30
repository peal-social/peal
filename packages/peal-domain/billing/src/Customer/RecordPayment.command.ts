import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Cents } from "../Meter.ts";

/** A first invoice was paid that took something: the threshold lifts for good. */
export class FirstInvoicePaid extends Domain.Event("FirstInvoicePaid", {
  invoiceId: Schema.NonEmptyString,
}) {}

/**
 * Report an invoice the payment provider says was paid, sent with the
 * provider's event id as the command id. One that took something (`amount`
 * above zero, a credit balance included) lifts the threshold and the cap on
 * social accounts; one of nothing changes nothing, and so does any after the
 * first. Never refused.
 */
export class RecordPayment extends Domain.Command(
  "RecordPayment",
  {
    input: { customerId: WorkspaceId, invoiceId: Schema.NonEmptyString, amount: Cents },
    events: [FirstInvoicePaid],
  },
  {
    description:
      "Records an invoice the payment provider says was paid. The first that took something lifts the threshold and the cap on social accounts. Never refused.",
  },
) {}
