import * as Domain from "@alchemy.run/domain";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { RecyclingRuleId } from "./RecyclingRule.id.ts";
import { RecyclingRuleUncounted } from "./RecyclingRules.aggregate.ts";
import { SourceFreed } from "./Repeated.aggregate.ts";

/**
 * Let an ended rule's source go, so another rule may repeat it, and stop
 * counting the rule. Sent by `RecyclingTidying`; `TidyingRecycling`
 * decides it with the rule, so a rule resumed since keeps both. A source
 * another rule took since stays its, and a rule not counted changes
 * nothing. Never refused.
 */
export class TidyRecycling extends Domain.Command(
  "TidyRecycling",
  {
    input: { ruleId: RecyclingRuleId, workspaceId: WorkspaceId, postId: PostId },
    events: [SourceFreed, RecyclingRuleUncounted],
  },
  {
    description:
      "Lets an ended recycling rule's source go and stops counting it, unless the rule was resumed since.",
  },
) {}
