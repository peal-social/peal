import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RecyclingRuleId } from "./RecyclingRule.id.ts";
import { EndReason } from "./RuleState.ts";

/** The rule ended, for `reason`: it makes no more occurrences. */
export class RecyclingEnded extends Domain.Event("RecyclingEnded", { reason: EndReason }) {}

/**
 * End a rule: the next occurrence could not be made, for `reason`. Sent by
 * `Recycler` for occurrence `occurrence`; a rule that made it since, or
 * that a member paused, resumed or ended meanwhile, records nothing.
 */
export class EndRecycling extends Domain.Command(
  "EndRecycling",
  {
    input: { ruleId: RecyclingRuleId, occurrence: Schema.Int, reason: EndReason },
    events: [RecyclingEnded],
  },
  { description: "Ends a recycling rule whose next occurrence could not be made." },
) {}
