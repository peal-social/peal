import * as Domain from "@alchemy.run/domain";
import { RuleCount } from "./RuleCount.aggregate.ts";

/** Removes a deleted workspace's count of its follow-up rules. */
export class DropRuleCount extends Domain.Rewrite("DropRuleCount", {
  of: RuleCount,
  delete: true,
}) {}
