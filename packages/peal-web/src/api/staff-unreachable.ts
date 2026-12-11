import { Schema } from "effect";

/** A staff call whose answer never came or could not be read. */
export class StaffUnreachable extends Schema.TaggedError<
  StaffUnreachable,
  { readonly brand: unique symbol }
>()("StaffUnreachable", {
  cause: Schema.Defect(),
}) {}
