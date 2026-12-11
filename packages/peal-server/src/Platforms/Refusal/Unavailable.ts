import * as Schema from "effect/Schema";

/**
 * The platform did not take the call, and the account is not at fault: it
 * did not answer, answered a 5xx, or refuses the server's app until its
 * operator acts (`code` then names it, one of `operatorRefusalCodes`).
 * Nothing changed there, so trying later is safe. It never marks an
 * account to reconnect.
 */
export class Unavailable extends Schema.TaggedError<
  Unavailable,
  { readonly brand: unique symbol }
>()("Unavailable", {
  code: Schema.NullOr(Schema.String),
}) {}
