import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { StaffReason } from "peal-domain-shared/StaffReason";

/** Staff settled the problem by hand: how, in `reason`, and the refund made, if one was. */
export class CreditProblemSettled extends Domain.Event("CreditProblemSettled", {
  by: Schema.String,
  reason: StaffReason,
  refundId: Schema.NullOr(Schema.NonEmptyString),
}) {}

/** No credit problem is recorded under this key. */
export class CreditProblemNotFound extends Domain.Rejection(
  "CreditProblemNotFound",
  { key: Schema.String },
  { httpApiStatus: 404, description: "No credit problem is recorded under this key." },
) {}

/** Settle a credit problem once staff paid the money back by hand. Settled already, it stays as it was. Staff only. */
export class SettleCreditProblem extends Domain.Command(
  "SettleCreditProblem",
  {
    middleware: [Session, Audited],
    input: {
      key: Schema.NonEmptyString,
      reason: StaffReason,
      refundId: Schema.NullOr(Schema.NonEmptyString),
    },
    events: [CreditProblemSettled],
    rejects: [StaffOnly, CreditProblemNotFound],
    reply: { settled: Schema.Boolean },
  },
  {
    description:
      "Settles money owed back that the payment provider did not give, once staff paid it by hand. Staff only.",
  },
) {}
