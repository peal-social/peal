import * as Domain from "@alchemy.run/domain";
import { FollowUpRule } from "./FollowUpRule.aggregate.ts";

/** Removes a deleted workspace's follow-up rule: every event, with its comment and who started and approved it. */
export class DropFollowUpRule extends Domain.Rewrite("DropFollowUpRule", {
  of: FollowUpRule,
  delete: true,
}) {}
