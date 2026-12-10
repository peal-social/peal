import { Schema } from "effect";

/** The current session could not be checked because the server was unreachable or errored. */
export class SessionLoadError extends Schema.TaggedError<
  SessionLoadError,
  { readonly brand: unique symbol }
>()("SessionLoadError", {
  message: Schema.String,
}) {}
