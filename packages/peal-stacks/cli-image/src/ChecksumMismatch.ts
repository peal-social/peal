import * as Schema from "effect/Schema";

/** A release file whose bytes are not the ones its SHA256SUMS lists. */
export class ChecksumMismatch extends Schema.TaggedError<ChecksumMismatch>()(
  "ChecksumMismatch",
  { file: Schema.String }
) {}
