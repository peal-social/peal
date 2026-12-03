import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Starter } from "../Post/Behalf.ts";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";
import { RuleApproval, RuleStatus, Sends } from "./RuleState.ts";
import { Scope, Trigger } from "./Terms.ts";

/** A member started a follow-up rule, acting as them from now on. */
export class FollowUpRuleStarted extends Domain.Event("FollowUpRuleStarted", {
  workspaceId: WorkspaceId,
  scope: Scope,
  ...Sends,
  trigger: Trigger,
  starter: Starter,
  approval: RuleApproval,
}) {}

/** The rule's scope took the rule: no other non-ended rule follows it. */
export class ScopeTaken extends Domain.Event("ScopeTaken", { ruleId: FollowUpRuleId }) {}

/** The rule counts against the workspace's 100. */
export class RuleCounted extends Domain.Event("RuleCounted", { ruleId: FollowUpRuleId }) {}

/** Another rule already has this id. */
export class FollowUpRuleExists extends Domain.Rejection(
  "FollowUpRuleExists",
  { ruleId: FollowUpRuleId },
  { httpApiStatus: 409, description: "A follow-up rule already has this id." },
) {}

/** Another rule that has not ended follows this post, or this social account. */
export class AlreadyFollowedUp extends Domain.Rejection(
  "AlreadyFollowedUp",
  { ruleId: FollowUpRuleId },
  {
    httpApiStatus: 409,
    description: "Another follow-up rule follows this post or account: stop it first.",
  },
) {}

/** The workspace keeps 100 rules active or paused. */
export class TooManyRules extends Domain.Rejection(
  "TooManyRules",
  { maximum: Schema.Int },
  {
    httpApiStatus: 409,
    description: "The workspace keeps as many follow-up rules as it may: stop one first.",
  },
) {}

/** The rule asks for neither a comment nor a repost. */
export class NothingToFollowUp extends Domain.Rejection(
  "NothingToFollowUp",
  {},
  { httpApiStatus: 422, description: "A follow-up rule asks for a comment, a repost, or both." },
) {}

/**
 * Start a rule that follows a post, or every post a social account publishes from
 * now on, with a comment under it, a repost of it, or both, once it has
 * enough likes or a while after it went live. It acts as whoever started
 * it, as they are when it acts.
 */
export class StartFollowUpRule extends Domain.Command(
  "StartFollowUpRule",
  {
    middleware: [Session, Audited],
    input: {
      ruleId: FollowUpRuleId,
      workspaceId: WorkspaceId,
      scope: Scope,
      ...Sends,
      trigger: Trigger,
    },
    events: [FollowUpRuleStarted, ScopeTaken, RuleCounted],
    rejects: [
      MissingPermission,
      FollowUpRuleExists,
      AlreadyFollowedUp,
      TooManyRules,
      NothingToFollowUp,
    ],
    reply: { status: RuleStatus, approval: RuleApproval },
  },
  {
    description:
      "Starts a follow-up rule on a post, or on every post a social account publishes from now on: a comment under the post, a repost of it, or both, once it has `likes` likes as analytics last counted them, or `minutes` after it went live, within 7 days, 10 a day per social account. Where the workspace holds its starter's posts for an approval, it waits for one. Needs post:schedule, or post:create where posts wait.",
  },
) {}
