import * as Schema from "effect/Schema";

/** A step's change failed on the server, or did not hold: the run stopped there. */
export class HostRefused extends Schema.TaggedError<
  HostRefused,
  { readonly brand: unique symbol }
>()("Peal.Host.HostRefused", {
  step: Schema.String,
  stderr: Schema.String,
}) {}
