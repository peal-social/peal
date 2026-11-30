import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";
import { FollowUpRuleNotFound } from "./FollowUpRuleNotFound.rejection.ts";
import { RuleAlreadyEnded } from "./RuleAlreadyEnded.rejection.ts";
import { RuleApproval, RuleStatus, Sends } from "./RuleState.ts";
import { NothingToFollowUp } from "./StartFollowUpRule.command.ts";
import { Trigger } from "./Terms.ts";

/**
 * A member changed what a rule sends or when. A change of what it sends
 * is approved by whoever made it when they approve posts in person and the
 * workspace does not hold them, and waits for an approval otherwise; a new
 * trigger keeps the approval as it was.
 */
export class FollowUpRuleChanged extends Domain.Event("FollowUpRuleChanged", {
  ...Sends,
  trigger: Trigger,
  approval: RuleApproval,
}) {}

/** Replace what a rule sends and when. `ChangingFollowUpRule` decides it with the workspace's settings. */
export class ChangeFollowUpRule extends Domain.Command(
  "ChangeFollowUpRule",
  {
    middleware: [Session, Audited],
    input: { ruleId: FollowUpRuleId, workspaceId: WorkspaceId, ...Sends, trigger: Trigger },
    events: [FollowUpRuleChanged],
    rejects: [MissingPermission, FollowUpRuleNotFound, RuleAlreadyEnded, NothingToFollowUp],
    reply: { status: RuleStatus, approval: RuleApproval },
  },
  {
    description:
      "Replaces a follow-up rule's comment, repost and trigger. A new comment or repost waits for an approval unless whoever changes it approves posts in person and the workspace does not hold their posts. Needs post:schedule, or to be the rule's starter.",
  },
) {}
