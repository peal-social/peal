import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { LookUp } from "../Rules/LookUp.middleware.ts";
import { RecyclingChanged } from "./ChangeRecycling.command.ts";
import { PostNotRecyclable } from "./PostNotRecyclable.rejection.ts";
import { RecyclingEndsTooSoon } from "./RecyclingEndsTooSoon.rejection.ts";
import { RecyclingPlatformNotSupported } from "./RecyclingPlatformNotSupported.rejection.ts";
import { RecyclingRuleId } from "./RecyclingRule.id.ts";
import { RecyclingRuleEnded } from "./RecyclingRuleEnded.rejection.ts";
import { RecyclingRuleNotFound } from "./RecyclingRuleNotFound.rejection.ts";
import { RecyclingRuleCounted } from "./RecyclingRules.aggregate.ts";
import { SourceTaken } from "./Repeated.aggregate.ts";
import { RuleReply } from "./RuleReply.ts";
import { TooManyRecyclingRules } from "./TooManyRecyclingRules.rejection.ts";
import { Variants } from "./Variant.ts";

/** A member set a paused rule, or one that ended for a reason they put right, going again: the next is due at `nextDueAt`. */
export class RecyclingResumed extends Domain.Event("RecyclingResumed", {
  nextDueAt: Schema.DateTimeUtc,
  variants: Variants,
}) {}

/**
 * Set a paused rule going again, or one that ended for a reason a member
 * can put right (the plan's room, the variants, a social account connected
 * again, a queue's times, the source scheduled again), with other variants
 * if given. `Resuming` decides it across the rule, its source's one rule
 * and the workspace's count, which an ended rule left.
 */
export class ResumeRecycling extends Domain.Command(
  "ResumeRecycling",
  {
    middleware: [Session, LookUp, Audited],
    input: {
      ruleId: RecyclingRuleId,
      workspaceId: WorkspaceId,
      // The rule's source, as its view says it.
      postId: PostId,
      variants: Schema.NullOr(Variants),
    },
    events: [RecyclingResumed, RecyclingChanged, SourceTaken, RecyclingRuleCounted],
    rejects: [
      MissingPermission,
      RecyclingRuleNotFound,
      RecyclingRuleEnded,
      RecyclingEndsTooSoon,
      PostNotRecyclable,
      RecyclingPlatformNotSupported,
      TooManyRecyclingRules,
    ],
    reply: RuleReply,
  },
  {
    description:
      "Sets a paused recycling rule going again, or one that ended because of the plan, the platforms' rules, its social accounts, its queue or its source, once that is put right; `variants` replaces its texts. Needs post:schedule, or to be the rule's starter.",
  },
) {}
