import * as Schema from "effect/Schema";

/** The delta cursor given was not issued by the delta endpoint or is malformed. */
export class InvalidDeltaCursor extends Schema.TaggedError<
  InvalidDeltaCursor,
  { readonly brand: unique symbol }
>()("InvalidDeltaCursor", {}) {}
