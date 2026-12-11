import * as Schema from "effect/Schema";

/** An operator's claim on the media folder did not hold: the store had another marker once it was written. */
export class ClaimLost extends Schema.TaggedError<ClaimLost, { readonly brand: unique symbol }>()(
  "ClaimLost",
  {},
) {}
