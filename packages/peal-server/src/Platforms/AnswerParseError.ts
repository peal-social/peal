import * as Schema from "effect/Schema";

/**
 * A 2xx answer to an SDK call that is not in the shape the adapter reads
 * (its own schema of the fields it uses, `answerAs`). Read as an SDK's
 * own parse error is (`sdkFailureOf`): unreadable, never a refusal.
 */
export class AnswerParseError extends Schema.TaggedError<
  AnswerParseError,
  { readonly brand: unique symbol }
>()("AnswerParseError", {}) {}
