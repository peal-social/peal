import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { RecyclingRuleId } from "./RecyclingRule.id.ts";

/** A rule took the post as its source, in the decision that started or resumed it. */
export class SourceTaken extends Domain.Event("SourceTaken", { ruleId: RecyclingRuleId }) {}

/** The rule that repeated the post ended. */
export class SourceFreed extends Domain.Event("SourceFreed", { ruleId: RecyclingRuleId }) {}

export const SourceState = Schema.Union([
  Schema.TaggedStruct("Free", {}),
  Schema.TaggedStruct("Repeated", { ruleId: RecyclingRuleId }),
]);
export type SourceState = typeof SourceState.Type;

/**
 * A post as a rule's source, and the rule that repeats it: the value kept
 * unique (one rule that has not ended a source) has an aggregate of its
 * own, which every decision that starts, resumes or tidies after a rule reads.
 */
export class Repeated extends Domain.Aggregate(
  "Repeated",
  {
    id: PostId,
    state: SourceState,
    initial: { _tag: "Free" },
    events: [SourceTaken, SourceFreed],
    evolve: {
      SourceTaken: (_, e) => ({ _tag: "Repeated" as const, ruleId: e.ruleId }),
      SourceFreed: () => ({ _tag: "Free" as const }),
    },
  },
  { description: "A post as a recycling rule's source, and the one rule that repeats it." },
) {}
