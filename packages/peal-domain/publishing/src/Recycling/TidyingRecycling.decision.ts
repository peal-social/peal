import * as Domain from "@alchemy.run/domain";
import { RecyclingRule } from "./RecyclingRule.aggregate.ts";
import { RecyclingRules, RecyclingRuleUncounted } from "./RecyclingRules.aggregate.ts";
import { Repeated, SourceFreed } from "./Repeated.aggregate.ts";
import { TidyRecycling } from "./TidyRecycling.command.ts";

/**
 * Tidy after a rule ended as one decision across the rule, its source's
 * one rule and the workspace's count, the three `Resuming` reads: the
 * source is freed and the rule uncounted only while the rule is still
 * ended, so a resume that commits first keeps both, and one that comes
 * after takes them again.
 */
export class TidyingRecycling extends Domain.Decision(TidyRecycling, {
  reads: { rule: RecyclingRule, source: Repeated, rules: RecyclingRules },
  keyOf: (cmd) => ({ rule: cmd.ruleId, source: cmd.postId, rules: cmd.workspaceId }),
  decide: ({ rule, source, rules }, cmd) => {
    const s = rule.state;
    if (
      s._tag !== "Kept" ||
      s.status._tag !== "Ended" ||
      s.sourcePostId !== cmd.postId ||
      s.workspaceId !== cmd.workspaceId
    ) {
      return [];
    }
    return [
      ...(source.state._tag === "Repeated" && source.state.ruleId === cmd.ruleId
        ? [source.record(SourceFreed.make({ ruleId: cmd.ruleId }))]
        : []),
      ...(rules.state.ruleIds.includes(cmd.ruleId)
        ? [rules.record(RecyclingRuleUncounted.make({ ruleId: cmd.ruleId }))]
        : []),
    ];
  },
}) {}
