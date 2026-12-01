import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ContractFacts } from "./Request.ts";

/** The payment provider refused for good to change the subscription (gone, or in a state it cannot change): staff look at it. */
export class ContractRefused extends Domain.Rejection("ContractRefused", { code: Schema.String }) {}

/** The payment provider refused for good to credit the invoice: what goes back is left to staff, as a credit problem. */
export class CreditRefused extends Domain.Rejection("CreditRefused", { code: Schema.String }) {}

/**
 * A customer's contract at the payment provider, as the contract functions
 * reach it. The server's adapter speaks to Stripe: `describe` reads the
 * subscription, its customer's verified VAT number and its paid invoices
 * with their lines; `cancelAt` sets it to end with its period (`at` null)
 * or on a day; `credit` gives back part of a paid invoice through a credit
 * note refunded to the payment method, under the key given and never twice
 * for one key, whatever the provider's own idempotency window; `end` ends
 * it at once, its usage to then invoiced when asked, and one already ended
 * is done. An outage or an answer it cannot read fails the call, and the
 * policy that made it runs again under the same keys.
 */
export class Contracts extends Domain.ExternalSystem(
  "Contracts",
  {
    describe: {
      args: { subscriptionId: Schema.NonEmptyString },
      success: ContractFacts,
    },
    cancelAt: {
      args: { subscriptionId: Schema.NonEmptyString, at: Schema.NullOr(Schema.DateTimeUtc), idempotencyKey: Schema.NonEmptyString },
      success: Schema.Struct({}),
      error: ContractRefused,
    },
    credit: {
      args: { invoiceId: Schema.NonEmptyString, amount: Schema.Int, idempotencyKey: Schema.NonEmptyString },
      success: Schema.Struct({}),
      error: CreditRefused,
    },
    end: {
      args: { subscriptionId: Schema.NonEmptyString, invoiceNow: Schema.Boolean, idempotencyKey: Schema.NonEmptyString },
      success: Schema.Struct({}),
    },
  },
  { description: "The payment provider for the contract functions: a subscription's facts, setting its end, crediting a paid invoice, ending it at once." },
) {}
