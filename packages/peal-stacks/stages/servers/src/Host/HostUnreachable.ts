import * as Schema from "effect/Schema";

/** The configuration's script could not run on the server: SSH refused, or nothing answered. */
export class HostUnreachable extends Schema.TaggedError<
  HostUnreachable,
  { readonly brand: unique symbol }
>()("Peal.Host.HostUnreachable", {
  reason: Schema.String,
}) {}
