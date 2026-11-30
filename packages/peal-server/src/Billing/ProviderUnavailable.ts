import * as Data from "effect/Data";
import type { ProviderOutcome } from "./ProviderOutcome.ts";

/**
 * A call to the payment provider that did not go through and may go again:
 * a defect of the run that made it, which the policy runs again.
 */
export class ProviderUnavailable extends Data.TaggedError("ProviderUnavailable")<{
  readonly operation: string;
  readonly outcome: ProviderOutcome;
}> {}
