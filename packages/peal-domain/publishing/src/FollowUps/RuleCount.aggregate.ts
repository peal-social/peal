import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";
import { RuleCounted } from "./StartFollowUpRule.command.ts";

/** A rule ended: it no longer counts. */
export class RuleUncounted extends Domain.Event("RuleUncounted", { ruleId: FollowUpRuleId }) {}

/** Stop counting a rule that ended. Sent by `FollowUpTidying`; one not counted changes nothing. */
export class UncountRule extends Domain.Command(
  "UncountRule",
  { input: { workspaceId: WorkspaceId, ruleId: FollowUpRuleId }, events: [RuleUncounted] },
  { description: "Stops counting a follow-up rule that ended." },
) {}

/** The workspace's follow-up rules active or paused: every start reads it, so a workspace keeps 100 at most. */
export class RuleCount extends Domain.Aggregate(
  "RuleCount",
  {
    id: WorkspaceId,
    state: Schema.Struct({ rules: Schema.Array(FollowUpRuleId) }),
    initial: { rules: [] },
    events: [RuleCounted],
    commands: [UncountRule],
    keyOf: (command) => command.workspaceId,
    decide: {
      UncountRule: (s, cmd) =>
        s.rules.includes(cmd.ruleId) ? [RuleUncounted.make({ ruleId: cmd.ruleId })] : [],
    },
    evolve: {
      RuleCounted: (s, e) => (s.rules.includes(e.ruleId) ? s : { rules: [...s.rules, e.ruleId] }),
      RuleUncounted: (s, e) => ({ rules: s.rules.filter((id) => id !== e.ruleId) }),
    },
  },
  { description: "A workspace's follow-up rules that have not ended, counted against its 100." },
) {}
