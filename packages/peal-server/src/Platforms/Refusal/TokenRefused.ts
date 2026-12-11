import * as Schema from "effect/Schema";

/**
 * The platform said, in its own terms (a 401, its error name for an
 * expired or revoked token), that the token, or the refresh token, is no
 * good. Nothing was taken. The gate renews once and tries once more; a
 * second refusal, or a refused renewal, marks the account to reconnect.
 */
export class TokenRefused extends Schema.TaggedError<
  TokenRefused,
  { readonly brand: unique symbol }
>()("TokenRefused", {}) {}
