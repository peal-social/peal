import * as Domain from "@alchemy.run/domain";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";

/** No follow-up rule of the caller's workspace has this id. */
export class FollowUpRuleNotFound extends Domain.Rejection(
  "FollowUpRuleNotFound",
  { ruleId: FollowUpRuleId },
  { httpApiStatus: 404, description: "No follow-up rule of the caller's workspace has this id." },
) {}
