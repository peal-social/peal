import { Data } from "effect";
import type { FailureReason } from "peal-domain-assistant/Generation/Brief";

/** A generation the editor waited for ended without a file, for this reason. */
export class GenerationFailed extends Data.TaggedError("GenerationFailed")<{
  readonly reason: FailureReason;
}> {}
