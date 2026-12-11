import * as Schema from "effect/Schema";

/**
 * A sign-in to an ad network did not end with a token: the person said no
 * at the network (`refused`), the network would not trade the code
 * (`codeRejected`), or what came back was not this sign-in's (`expired`,
 * `notYours`). Never the network's words.
 */
export class SignInFailed extends Schema.TaggedError<
  SignInFailed,
  { readonly brand: unique symbol }
>()("SignInFailed", {
  reason: Schema.Literals(["refused", "codeRejected", "expired", "notYours"]),
}) {}
