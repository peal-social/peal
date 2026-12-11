import * as Schema from "effect/Schema";

/**
 * A platform answered an SDK call with a redirect (a 3xx but 304), which
 * is never followed: the call fails with that status (`sdkFailureOf`), so
 * a write redirected elsewhere is never read as made, and nothing is sent
 * to the address it names.
 */
export class Redirected extends Schema.TaggedError<Redirected, { readonly brand: unique symbol }>()(
  "Redirected",
  {
    status: Schema.Finite,
  },
) {}
