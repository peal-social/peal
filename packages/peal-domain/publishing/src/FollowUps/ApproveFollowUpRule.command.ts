import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";
import { FollowUpRuleNotFound } from "./FollowUpRuleNotFound.rejection.ts";
import { RuleAlreadyEnded } from "./RuleAlreadyEnded.rejection.ts";
import { RuleApproval, RuleStatus } from "./RuleState.ts";

/** A member who approves posts approved what the rule sends. */
export class FollowUpRuleApproved extends Domain.Event("FollowUpRuleApproved", { by: UserId }) {}

/**
 * Approve what a rule sends, whatever its approval was: one that needed
 * none may come to need one when the workspace starts holding its
 * starter's posts. One approved already stays as it was approved.
 */
export class ApproveFollowUpRule extends Domain.Command(
  "ApproveFollowUpRule",
  {
    middleware: [Session, Audited],
    input: { ruleId: FollowUpRuleId },
    events: [FollowUpRuleApproved],
    rejects: [MissingPermission, FollowUpRuleNotFound, RuleAlreadyEnded],
    reply: { status: RuleStatus, approval: RuleApproval },
  },
  {
    description:
      "Approves what a follow-up rule sends. Only a member in person: never an application, never staff acting as a member. Needs post:approve.",
  },
) {}
