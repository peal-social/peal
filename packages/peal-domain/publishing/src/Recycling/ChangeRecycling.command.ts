import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { Ending } from "./Interval.ts";
import { RecyclingEndsTooSoon } from "./RecyclingEndsTooSoon.rejection.ts";
import { RecyclingRuleId } from "./RecyclingRule.id.ts";
import { RecyclingRuleEnded } from "./RecyclingRuleEnded.rejection.ts";
import { RecyclingRuleNotFound } from "./RecyclingRuleNotFound.rejection.ts";
import { RuleReply } from "./RuleReply.ts";
import { Variants } from "./Variant.ts";

/** A member changed a rule's ending or its variants. */
export class RecyclingChanged extends Domain.Event("RecyclingChanged", {
  ending: Ending,
  variants: Variants,
}) {}

/** Change a rule's ending or its variants. An ended rule changes no more, but by resuming it. */
export class ChangeRecycling extends Domain.Command(
  "ChangeRecycling",
  {
    middleware: [Session, Audited],
    input: { ruleId: RecyclingRuleId, ending: Ending, variants: Variants },
    events: [RecyclingChanged],
    rejects: [MissingPermission, RecyclingRuleNotFound, RecyclingRuleEnded, RecyclingEndsTooSoon],
    reply: RuleReply,
  },
  {
    description:
      "Replaces a recycling rule's ending and text variants. An ending that leaves out the occurrence already planned is refused. Needs post:schedule, or to be the rule's starter.",
  },
) {}
