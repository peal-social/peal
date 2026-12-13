import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { isApplication } from "../Approval/Admission.ts";
import { Settings } from "../Approval/Settings.aggregate.ts";
import { approvePosts } from "../Permissions.ts";
import { ChangeFollowUpRule, FollowUpRuleChanged } from "./ChangeFollowUpRule.command.ts";
import { FollowUpRule, mayManage, standingOfRule } from "./FollowUpRule.aggregate.ts";
import { FollowUpRuleNotFound } from "./FollowUpRuleNotFound.rejection.ts";
import { RuleAlreadyEnded } from "./RuleAlreadyEnded.rejection.ts";
import type { RuleApproval } from "./RuleState.ts";
import { NothingToFollowUp } from "./StartFollowUpRule.command.ts";
import { isHeld } from "./Terms.ts";

/**
 * Change a rule as one decision with the workspace's settings: a change of
 * what it sends is approved by whoever made it when they approve posts in
 * person and the workspace does not hold their posts, and waits for an
 * approval otherwise, as the rule acts as its starter, whose posts may be
 * held whoever changes it. A new trigger keeps the approval.
 */
export class ChangingFollowUpRule extends Domain.Decision(ChangeFollowUpRule, {
  reads: { rule: FollowUpRule, settings: Settings },
  keyOf: (cmd) => ({ rule: cmd.ruleId, settings: cmd.workspaceId }),
  decide: Effect.fn(function* ({ rule, settings }, cmd, { now }) {
    const s = rule.state;
    if (s._tag !== "Kept" || s.workspaceId !== cmd.workspaceId)
      return yield* FollowUpRuleNotFound.make({ ruleId: cmd.ruleId });
    const actor = yield* mayManage(s);
    if (s.status._tag === "Ended")
      return yield* RuleAlreadyEnded.make({ ruleId: cmd.ruleId, reason: s.status.reason });
    if (cmd.comment === null && !cmd.repost) return yield* NothingToFollowUp.make();

    const sendsOther = cmd.comment !== s.comment || cmd.repost !== s.repost;
    const approves =
      actor.permissions.includes(approvePosts) &&
      !isApplication(actor.via) &&
      !isHeld(settings.state.approvals, actor.permissions, actor.via);
    let approval: RuleApproval = s.approval;
    if (sendsOther) {
      approval = approves ? { _tag: "Approved", by: actor.userId, at: now } : { _tag: "Pending" };
    }
    return [
      rule.record(
        FollowUpRuleChanged.make({
          comment: cmd.comment,
          repost: cmd.repost,
          trigger: cmd.trigger,
          approval,
        }),
      ),
    ];
  }),
  reply: ({ rule }) => standingOfRule(rule),
}) {}
