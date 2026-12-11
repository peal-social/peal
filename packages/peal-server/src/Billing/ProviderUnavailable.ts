import * as Schema from "effect/Schema";
import { ProviderOutcome } from "./ProviderOutcome.ts";

/**
 * A call to the payment provider that did not go through and may go again:
 * a defect of the run that made it, which the policy runs again.
 */
export class ProviderUnavailable extends Schema.TaggedError<
  ProviderUnavailable,
  { readonly brand: unique symbol }
>()("ProviderUnavailable", {
  operation: Schema.String,
  outcome: ProviderOutcome,
}) {}
