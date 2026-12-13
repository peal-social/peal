import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { isImpersonated } from "../Approval/Admission.ts";
import { Settings } from "../Approval/Settings.aggregate.ts";
import { createPosts, schedulePosts } from "../Permissions.ts";
import { Followed } from "./Followed.aggregate.ts";
import { FollowUpRule, standingOfRule } from "./FollowUpRule.aggregate.ts";
import { scopeKeyOf } from "./FollowUpRule.id.ts";
import { RuleCount } from "./RuleCount.aggregate.ts";
import {
  AlreadyFollowedUp,
  FollowUpRuleExists,
  FollowUpRuleStarted,
  NothingToFollowUp,
  RuleCounted,
  ScopeTaken,
  StartFollowUpRule,
  TooManyRules,
} from "./StartFollowUpRule.command.ts";
import { isHeld, maxRulesPerWorkspace } from "./Terms.ts";

/**
 * Start a rule as one decision across the rule, the post or social account it
 * follows, the workspace's count of rules and its settings: one rule that
 * has not ended a post or social account, 100 a workspace, and an approval to
 * wait for where the workspace holds its starter's posts. Whoever may
 * schedule starts one; where posts wait, so does whoever may write them.
 */
export class StartingFollowUpRule extends Domain.Decision(StartFollowUpRule, {
  reads: { rule: FollowUpRule, followed: Followed, count: RuleCount, settings: Settings },
  keyOf: (cmd) => ({
    rule: cmd.ruleId,
    followed: scopeKeyOf(cmd.workspaceId, cmd.scope),
    count: cmd.workspaceId,
    settings: cmd.workspaceId,
  }),
  decide: Effect.fn(function* ({ rule, followed, count, settings }, cmd) {
    const actor = yield* CurrentActor;
    if (
      actor._tag !== "Member" ||
      actor.workspaceId !== cmd.workspaceId ||
      isImpersonated(actor.via)
    ) {
      return yield* MissingPermission.make({ permission: schedulePosts });
    }
    const held = isHeld(settings.state.approvals, actor.permissions, actor.via);
    const may =
      actor.permissions.includes(schedulePosts) ||
      (held && actor.permissions.includes(createPosts));
    if (!may) return yield* MissingPermission.make({ permission: schedulePosts });
    if (cmd.comment === null && !cmd.repost) return yield* NothingToFollowUp.make();
    if (rule.state._tag !== "Absent") return yield* FollowUpRuleExists.make({ ruleId: cmd.ruleId });
    if (followed.state._tag === "Taken")
      return yield* AlreadyFollowedUp.make({ ruleId: followed.state.ruleId });
    if (count.state.rules.length >= maxRulesPerWorkspace)
      return yield* TooManyRules.make({ maximum: maxRulesPerWorkspace });

    return [
      rule.record(
        FollowUpRuleStarted.make({
          workspaceId: cmd.workspaceId,
          scope: cmd.scope,
          comment: cmd.comment,
          repost: cmd.repost,
          trigger: cmd.trigger,
          starter: { userId: actor.userId, ...(actor.via === undefined ? {} : { via: actor.via }) },
          approval: held ? { _tag: "Pending" } : { _tag: "NotNeeded" },
        }),
      ),
      followed.record(ScopeTaken.make({ ruleId: cmd.ruleId })),
      count.record(RuleCounted.make({ ruleId: cmd.ruleId })),
    ];
  }),
  reply: ({ rule }) => standingOfRule(rule),
}) {}
