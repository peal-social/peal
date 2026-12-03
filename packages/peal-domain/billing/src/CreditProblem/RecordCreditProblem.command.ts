import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** Why money owed back did not reach the customer: the provider refused the credit, or the refund failed. */
export const CreditProblemKind = Schema.Literals(["creditRefused", "refundFailed"]);
export type CreditProblemKind = typeof CreditProblemKind.Type;

/** Money owed back that the payment provider did not give, for staff to settle by hand. */
export class CreditProblemRecorded extends Domain.Event("CreditProblemRecorded", {
  kind: CreditProblemKind,
  /** In the currency's minor units. */
  amount: Schema.Int,
  currency: Schema.NonEmptyString,
  /** The provider's code or failure reason, as it gave it; null when it gave none. */
  code: Schema.NullOr(Schema.String),
  /** The refund, or the subscription credited, at the provider. */
  reference: Schema.NonEmptyString,
}) {}

/**
 * Record money owed back that the payment provider did not give: a refund
 * it reports failed, sent with its event's id as the command id. Keyed by
 * the problem (`refund:<refundId>`), so a problem reported again is
 * recorded once. Never refused.
 */
export class RecordCreditProblem extends Domain.Command(
  "RecordCreditProblem",
  {
    input: {
      key: Schema.NonEmptyString,
      kind: CreditProblemKind,
      amount: Schema.Int,
      currency: Schema.NonEmptyString,
      code: Schema.NullOr(Schema.String),
      reference: Schema.NonEmptyString,
    },
    events: [CreditProblemRecorded],
  },
  {
    description:
      "Records money owed back that the payment provider did not give, for staff. Never refused.",
  },
) {}
