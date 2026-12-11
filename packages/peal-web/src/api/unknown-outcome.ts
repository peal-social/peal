import { Schema } from "effect";

/**
 * The outcome of a command neither its answer nor its failure came back
 * for: it may have been decided. Sent again with the same `commandId`, it
 * is never decided twice: the model answers the first receipt.
 */
export class UnknownOutcome extends Schema.TaggedError<
  UnknownOutcome,
  { readonly brand: unique symbol }
>()("UnknownOutcome", {
  commandId: Schema.String,
}) {}
