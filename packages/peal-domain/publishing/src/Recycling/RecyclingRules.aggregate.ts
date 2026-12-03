import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { RecyclingRuleId } from "./RecyclingRule.id.ts";

/** The most rules a workspace keeps active or paused, whatever its plan. */
export const maxRulesPerWorkspace = 100;

/** A rule was started or resumed: it counts. */
export class RecyclingRuleCounted extends Domain.Event("RecyclingRuleCounted", {
  ruleId: RecyclingRuleId,
}) {}

/** A rule ended: it no longer counts. */
export class RecyclingRuleUncounted extends Domain.Event("RecyclingRuleUncounted", {
  ruleId: RecyclingRuleId,
}) {}

/**
 * A workspace's rules that have not ended, so it never keeps more than
 * `maxRulesPerWorkspace`: every decision that starts or resumes one reads it.
 */
export class RecyclingRules extends Domain.Aggregate(
  "RecyclingRules",
  {
    id: WorkspaceId,
    state: Schema.Struct({ ruleIds: Schema.Array(RecyclingRuleId) }),
    initial: { ruleIds: [] },
    events: [RecyclingRuleCounted, RecyclingRuleUncounted],
    evolve: {
      RecyclingRuleCounted: (s, e) =>
        s.ruleIds.includes(e.ruleId) ? s : { ruleIds: [...s.ruleIds, e.ruleId] },
      RecyclingRuleUncounted: (s, e) => ({ ruleIds: s.ruleIds.filter((id) => id !== e.ruleId) }),
    },
  },
  { description: "A workspace's recycling rules that have not ended, counted against its limit." },
) {}

/** Whether one more rule fits, for a rule not already counted. */
export const hasRoomFor = (
  ruleIds: ReadonlyArray<RecyclingRuleId>,
  ruleId: RecyclingRuleId,
): boolean => ruleIds.includes(ruleId) || ruleIds.length < maxRulesPerWorkspace;
