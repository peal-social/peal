import * as Schema from "effect/Schema";

/** The mail transport did not take an email. */
export class MailDeliveryFailed extends Schema.TaggedError<
  MailDeliveryFailed,
  { readonly brand: unique symbol }
>()("MailDeliveryFailed", {
  cause: Schema.Defect(),
  /**
   * Whether sending it again later may work: a refused connection, a rate
   * limit or a spent quota may; a refused sender or address will not.
   */
  retryable: Schema.Boolean,
}) {}
