import * as Schema from "effect/Schema";

/**
 * The platform refused what was sent, as sent: nothing went live, and the
 * same call would be refused again. `code` is the platform's error name or
 * the HTTP status (`http422`), for support: never its message, which may
 * quote the content.
 */
export class ContentRefused extends Schema.TaggedError<
  ContentRefused,
  { readonly brand: unique symbol }
>()("ContentRefused", {
  code: Schema.String,
}) {}
