import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";
import { FollowUpRuleNotFound } from "./FollowUpRuleNotFound.rejection.ts";
import { EndReason, RuleApproval, RuleStatus } from "./RuleState.ts";

/**
 * The rule ended, and why. What it armed and did not send is given up when
 * it falls due; its post or social account is free for another rule, and it no
 * longer counts against the workspace's 100 (`FollowUpTidying`).
 */
export class FollowUpRuleEnded extends Domain.Event("FollowUpRuleEnded", { reason: EndReason }) {}

/** Stop a rule. Stopping one that ended does nothing. */
export class StopFollowUpRule extends Domain.Command(
  "StopFollowUpRule",
  {
    middleware: [Session, Audited],
    input: { ruleId: FollowUpRuleId },
    events: [FollowUpRuleEnded],
    rejects: [MissingPermission, FollowUpRuleNotFound],
    reply: { status: RuleStatus, approval: RuleApproval },
  },
  {
    description:
      "Stops a follow-up rule for good: what it has not sent is given up, and its post or social account is free for another rule. Needs post:schedule, or to be the rule's starter.",
  },
) {}

/**
 * End a rule the model can no longer carry out: its starter left
 * (`starterGone`), or every follow-up it armed on its post ended
 * (`completed`). Sent by `SendFollowUp` and `FollowUpTidying`.
 */
export class EndFollowUpRule extends Domain.Command(
  "EndFollowUpRule",
  { input: { ruleId: FollowUpRuleId, reason: EndReason }, events: [FollowUpRuleEnded] },
  {
    description:
      "Ends a follow-up rule its starter can no longer carry out, or that has nothing left to do.",
  },
) {}
