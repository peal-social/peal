import { Schema } from "effect";

/** A staff call the server refused, by the refusal's tag and status. */
export class StaffRefused extends Schema.TaggedError<
  StaffRefused,
  { readonly brand: unique symbol }
>()("StaffRefused", {
  status: Schema.Finite,
  tag: Schema.String,
}) {}
