import * as Schema from "effect/Schema";

/** The email service could not take a message. */
export class MailNotSent extends Schema.TaggedError<
  MailNotSent,
  { readonly brand: unique symbol }
>()("MailNotSent", {
  cause: Schema.Defect(),
}) {}
