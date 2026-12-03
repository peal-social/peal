import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { FollowUpRuleId, ScopeKey } from "./FollowUpRule.id.ts";
import { ScopeTaken } from "./StartFollowUpRule.command.ts";

/** The rule that followed the post or social account ended: another may follow it. */
export class ScopeFreed extends Domain.Event("ScopeFreed", { ruleId: FollowUpRuleId }) {}

/** Let a post or social account go once its rule ended. Sent by `FollowUpTidying`; another rule's stays its. */
export class FreeScope extends Domain.Command(
  "FreeScope",
  { input: { scopeKey: ScopeKey, ruleId: FollowUpRuleId }, events: [ScopeFreed] },
  { description: "Lets a post or social account go once the rule that followed it ended." },
) {}

export const FollowedState = Schema.Union([
  Schema.TaggedStruct("Free", {}),
  Schema.TaggedStruct("Taken", { ruleId: FollowUpRuleId }),
]);
export type FollowedState = typeof FollowedState.Type;

/**
 * One post, or one social account, and the rule that follows it: the value kept to
 * one non-ended rule has an aggregate of its own, and starting a rule reads
 * it, so two rules on one post cannot both start. The arming policy reads
 * it too, to find the rule that covers a post that went live.
 */
export class Followed extends Domain.Aggregate(
  "Followed",
  {
    id: ScopeKey,
    state: FollowedState,
    initial: { _tag: "Free" },
    events: [ScopeTaken],
    commands: [FreeScope],
    keyOf: (command) => command.scopeKey,
    decide: {
      FreeScope: (s, cmd) =>
        s._tag === "Taken" && s.ruleId === cmd.ruleId
          ? [ScopeFreed.make({ ruleId: cmd.ruleId })]
          : [],
    },
    evolve: {
      ScopeTaken: (_, e) => ({ _tag: "Taken" as const, ruleId: e.ruleId }),
      ScopeFreed: () => ({ _tag: "Free" as const }),
    },
  },
  { description: "A post or a social account, and the one follow-up rule that follows it." },
) {}
