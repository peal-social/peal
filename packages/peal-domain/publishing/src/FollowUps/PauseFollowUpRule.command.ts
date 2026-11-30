import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";
import { FollowUpRuleNotFound } from "./FollowUpRuleNotFound.rejection.ts";
import { RuleAlreadyEnded } from "./RuleAlreadyEnded.rejection.ts";
import { RuleApproval, RuleStatus } from "./RuleState.ts";

/** A member paused a rule: what falls due meanwhile waits, within its window. */
export class FollowUpRulePaused extends Domain.Event("FollowUpRulePaused", {}) {}

/** Pause a rule. Pausing one paused does nothing. */
export class PauseFollowUpRule extends Domain.Command(
  "PauseFollowUpRule",
  {
    middleware: [Session, Audited],
    input: { ruleId: FollowUpRuleId },
    events: [FollowUpRulePaused],
    rejects: [MissingPermission, FollowUpRuleNotFound, RuleAlreadyEnded],
    reply: { status: RuleStatus, approval: RuleApproval },
  },
  {
    description:
      "Pauses a follow-up rule: what falls due meanwhile waits, and expires if its 7 days pass. Needs post:schedule, or to be the rule's starter.",
  },
) {}
