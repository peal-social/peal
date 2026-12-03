import * as Domain from "@alchemy.run/domain";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";
import { EndReason } from "./RuleState.ts";

/** The rule ended: it changes no more. Start another. */
export class RuleAlreadyEnded extends Domain.Rejection(
  "RuleAlreadyEnded",
  { ruleId: FollowUpRuleId, reason: EndReason },
  {
    httpApiStatus: 409,
    description: "The follow-up rule ended and changes no more: start another.",
  },
) {}
