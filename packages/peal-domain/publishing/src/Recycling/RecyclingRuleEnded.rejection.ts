import * as Domain from "@alchemy.run/domain";
import { RecyclingRuleId } from "./RecyclingRule.id.ts";
import { EndReason } from "./RuleState.ts";

/** The rule ended, for `reason`, and that ending cannot be put right by resuming it: start another. */
export class RecyclingRuleEnded extends Domain.Rejection(
  "RecyclingRuleEnded",
  { ruleId: RecyclingRuleId, reason: EndReason },
  {
    httpApiStatus: 409,
    description:
      "The rule ended, and changes no more; one that ended for a reason a member can put right is resumed.",
  },
) {}
