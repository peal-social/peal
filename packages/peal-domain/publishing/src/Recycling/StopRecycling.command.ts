import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { RecyclingEnded } from "./EndRecycling.command.ts";
import { RecyclingRuleId } from "./RecyclingRule.id.ts";
import { RecyclingRuleNotFound } from "./RecyclingRuleNotFound.rejection.ts";
import { RuleReply } from "./RuleReply.ts";

/** Stop a rule for good (`stopped`). The posts it made keep their times; an ended rule stays as it ended. */
export class StopRecycling extends Domain.Command(
  "StopRecycling",
  {
    middleware: [Session, Audited],
    input: { ruleId: RecyclingRuleId },
    events: [RecyclingEnded],
    rejects: [MissingPermission, RecyclingRuleNotFound],
    reply: RuleReply,
  },
  {
    description:
      "Stops a recycling rule for good. The posts it made keep their times. Needs post:schedule, or to be the rule's starter.",
  },
) {}
