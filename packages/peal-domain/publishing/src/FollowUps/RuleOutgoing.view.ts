import * as Domain from "@alchemy.run/domain";
import { FollowUpRule } from "./FollowUpRule.aggregate.ts";
import { ruleFold, RuleState } from "./RuleState.ts";

/**
 * What the platforms' gate reads to send a follow-up: the rule's comment,
 * by the rule's id, so no text travels in a saga's payload or a call.
 * Internal: no middleware, served only in process.
 */
export class RuleOutgoing extends Domain.View(
  "RuleOutgoing",
  {
    from: [FollowUpRule],
    key: FollowUpRule,
    state: RuleState,
    initial: { _tag: "Absent" },
    evolve: {
      FollowUpRuleStarted: (s, e, { at }) => ruleFold.FollowUpRuleStarted(s, e, at),
      FollowUpRuleChanged: (s, e) => ruleFold.FollowUpRuleChanged(s, e),
      FollowUpRulePaused: (s, e, { at }) => ruleFold.FollowUpRulePaused(s, e, at),
      FollowUpRuleResumed: (s, e) => ruleFold.FollowUpRuleResumed(s, e),
      FollowUpRuleApproved: (s, e, { at }) => ruleFold.FollowUpRuleApproved(s, e, at),
      FollowUpRuleEnded: (s, e, { at }) => ruleFold.FollowUpRuleEnded(s, e, at),
    },
  },
  { description: "A follow-up rule's comment, for the platforms' gate to send, in process only." },
) {}
