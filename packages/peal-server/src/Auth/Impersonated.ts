import * as Schema from "effect/Schema";

/** A session staff act as someone in, refused by Peal's own routes that change something. */
export class Impersonated extends Schema.TaggedError<
  Impersonated,
  { readonly brand: unique symbol }
>()("Impersonated", {}) {}
