import * as Schema from "effect/Schema";

/**
 * A request to cancel a contract or to withdraw from it: drawn by the
 * server when the request comes (a member's in their session, or anyone's
 * from the form), so the same request sent again records nothing.
 */
export const ContractRequestId = Schema.NonEmptyString.check(Schema.isMaxLength(64)).pipe(
  Schema.brand("ContractRequestId"),
);
export type ContractRequestId = typeof ContractRequestId.Type;
