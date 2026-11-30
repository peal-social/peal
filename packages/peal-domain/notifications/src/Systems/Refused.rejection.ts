import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * The mail transport refused the email, and sent nothing. `refusedFor` says
 * when no later try may send it: the recipient's address was refused, or
 * the transport holds another email under its key, which may have gone
 * out. Null when the refusal is the sender's, the domain's or the
 * message's, which the operator may put right.
 */
export class Refused extends Domain.Rejection("Refused", {
  refusedFor: Schema.NullOr(Schema.Literals(["recipient", "duplicate"])),
}) {}
