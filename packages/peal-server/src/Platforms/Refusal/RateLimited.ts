import * as Schema from "effect/Schema";

/**
 * The platform asked to slow down before taking anything (a 429, a daily
 * allowance spent). `retryAfterMillis` is how long it asked to wait, when
 * it said; `code` names a daily allowance. It never marks an account.
 */
export class RateLimited extends Schema.TaggedError<
  RateLimited,
  { readonly brand: unique symbol }
>()("RateLimited", {
  code: Schema.NullOr(Schema.String),
  retryAfterMillis: Schema.NullOr(Schema.Int),
}) {}
