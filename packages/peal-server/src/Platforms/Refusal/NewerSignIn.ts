import * as Schema from "effect/Schema";

/**
 * A member signed in again since the set a renewal was asked for was
 * read: the vault holds the sign-in's newer set, `generation`. Nothing was
 * renewed: the old set's grant may be gone, and a renewal of it must never
 * replace what a member signed in with. The caller uses the newer set.
 */
export class NewerSignIn extends Schema.TaggedError<
  NewerSignIn,
  { readonly brand: unique symbol }
>()("NewerSignIn", {
  generation: Schema.Int,
}) {}
