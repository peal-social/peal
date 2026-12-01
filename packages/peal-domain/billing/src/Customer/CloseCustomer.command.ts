import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * The customer was closed with the workspace that pays: `subscriptions` are
 * those the payment provider might still bill, each told to end at once
 * (`Closing`). It reads as never opened: no order, spend cap or portal,
 * and no more daily peaks of social accounts.
 */
export class CustomerClosed extends Domain.Event("CustomerClosed", {
  subscriptions: Schema.Array(Schema.NonEmptyString),
}) {}

/**
 * Close the customer, as its paying workspace is erased: every subscription
 * the provider might still bill ends at once at the provider, without
 * proration, and the customer reads as never opened. Sent by the server's
 * erasure, as the system, with a command id named after the workspace; a
 * customer never opened, or closed already, records nothing.
 */
export class CloseCustomer extends Domain.Command(
  "CloseCustomer",
  {
    input: { customerId: WorkspaceId },
    events: [CustomerClosed],
  },
  {
    description:
      "Closes a customer as its paying workspace is erased: every subscription the payment provider might still bill is ended at once, and the customer takes no more orders.",
  },
) {}
