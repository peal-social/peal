import * as Domain from "@alchemy.run/domain";
import { RecyclingRuleId } from "./RecyclingRule.id.ts";

/** No recycling rule of the caller's workspace has this id. */
export class RecyclingRuleNotFound extends Domain.Rejection(
  "RecyclingRuleNotFound",
  { ruleId: RecyclingRuleId },
  { httpApiStatus: 404, description: "No recycling rule of the caller's workspace has this id." },
) {}
