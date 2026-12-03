import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { RecyclingRuleId } from "./RecyclingRule.id.ts";
import { RecyclingRuleEnded } from "./RecyclingRuleEnded.rejection.ts";
import { RecyclingRuleNotFound } from "./RecyclingRuleNotFound.rejection.ts";
import { RuleReply } from "./RuleReply.ts";

/** A member paused a rule: it makes nothing until resumed. */
export class RecyclingPaused extends Domain.Event("RecyclingPaused", {}) {}

/** Pause a rule. A paused one stays so; an ended one is refused. */
export class PauseRecycling extends Domain.Command(
  "PauseRecycling",
  {
    middleware: [Session, Audited],
    input: { ruleId: RecyclingRuleId },
    events: [RecyclingPaused],
    rejects: [MissingPermission, RecyclingRuleNotFound, RecyclingRuleEnded],
    reply: RuleReply,
  },
  {
    description:
      "Pauses a recycling rule: it makes nothing until resumed. Needs post:schedule, or to be the rule's starter.",
  },
) {}
