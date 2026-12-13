import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Followed, FreeScope } from "./Followed.aggregate.ts";
import { FollowUpRule } from "./FollowUpRule.aggregate.ts";
import { scopeKeyOf } from "./FollowUpRule.id.ts";
import { RuleCount, UncountRule } from "./RuleCount.aggregate.ts";
import { FollowUpRuleEnded } from "./StopFollowUpRule.command.ts";

/**
 * Whenever a rule ends, let its post or social account go for another rule and
 * stop counting it. Both are safe to run twice: a scope another rule took
 * since stays its, and a rule not counted changes nothing.
 */
export class FollowUpTidying extends Domain.Policy(
  "FollowUpTidying",
  { from: FollowUpRule, on: [FollowUpRuleEnded] },
  { description: "Frees an ended rule's post or social account, and stops counting it." },
) {}

export const FollowUpTidyingLive = FollowUpTidying.toLayer(
  Effect.gen(function* () {
    const rules = yield* FollowUpRule;
    const followed = yield* Followed;
    const counts = yield* RuleCount;

    return Effect.fn(function* ({ source }) {
      const rule = yield* rules.get(source);
      if (rule._tag !== "Kept") return;
      yield* followed.send(
        FreeScope.make({ scopeKey: scopeKeyOf(rule.workspaceId, rule.scope), ruleId: source.id }),
      );
      yield* counts.send(UncountRule.make({ workspaceId: rule.workspaceId, ruleId: source.id }));
    });
  }),
);
