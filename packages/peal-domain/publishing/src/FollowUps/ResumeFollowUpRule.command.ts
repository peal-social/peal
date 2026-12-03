import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";
import { FollowUpRuleNotFound } from "./FollowUpRuleNotFound.rejection.ts";
import { RuleAlreadyEnded } from "./RuleAlreadyEnded.rejection.ts";
import { RuleApproval, RuleStatus } from "./RuleState.ts";

/** A member set a paused rule going again. */
export class FollowUpRuleResumed extends Domain.Event("FollowUpRuleResumed", {}) {}

/** Set a paused rule going again. One already going does nothing. */
export class ResumeFollowUpRule extends Domain.Command(
  "ResumeFollowUpRule",
  {
    middleware: [Session, Audited],
    input: { ruleId: FollowUpRuleId },
    events: [FollowUpRuleResumed],
    rejects: [MissingPermission, FollowUpRuleNotFound, RuleAlreadyEnded],
    reply: { status: RuleStatus, approval: RuleApproval },
  },
  {
    description:
      "Sets a paused follow-up rule going again. Needs post:schedule, or to be the rule's starter.",
  },
) {}
