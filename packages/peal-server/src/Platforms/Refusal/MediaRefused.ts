import * as Schema from "effect/Schema";

/**
 * The platform refused a file (its type, its size, its processing), or the
 * adapter refused it before sending, by a limit the platform states.
 * `code` is a name (`tooLarge`, `unsupportedType`, `processingFailed`, the
 * platform's error name), never a message.
 */
export class MediaRefused extends Schema.TaggedError<
  MediaRefused,
  { readonly brand: unique symbol }
>()("MediaRefused", {
  code: Schema.String,
}) {}
