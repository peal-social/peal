import * as Schema from "effect/Schema";

/** A release file whose bytes are not the ones its SHA256SUMS lists. */
export class ChecksumMismatch extends Schema.TaggedError<
  ChecksumMismatch,
  { readonly brand: unique symbol }
>()("ChecksumMismatch", {
  file: Schema.String,
}) {}
