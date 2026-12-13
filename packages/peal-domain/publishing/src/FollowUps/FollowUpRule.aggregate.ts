import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { isApplication, isImpersonated } from "../Approval/Admission.ts";
import { approvePosts, schedulePosts } from "../Permissions.ts";
import { ApproveFollowUpRule, FollowUpRuleApproved } from "./ApproveFollowUpRule.command.ts";
import { FollowUpRuleChanged } from "./ChangeFollowUpRule.command.ts";
import { FollowUpRuleId } from "./FollowUpRule.id.ts";
import { FollowUpRuleNotFound } from "./FollowUpRuleNotFound.rejection.ts";
import { FollowUpRulePaused, PauseFollowUpRule } from "./PauseFollowUpRule.command.ts";
import { FollowUpRuleResumed, ResumeFollowUpRule } from "./ResumeFollowUpRule.command.ts";
import { RuleAlreadyEnded } from "./RuleAlreadyEnded.rejection.ts";
import { type Kept, ruleFold, RuleState } from "./RuleState.ts";
import { FollowUpRuleStarted } from "./StartFollowUpRule.command.ts";
import {
  EndFollowUpRule,
  FollowUpRuleEnded,
  StopFollowUpRule,
} from "./StopFollowUpRule.command.ts";

/**
 * Who may change a rule: a member of its workspace who may schedule, or
 * the member who started it; never staff acting as a member.
 */
export const mayManage = Effect.fn(function* (rule: Kept) {
  const actor = yield* CurrentActor;
  if (
    actor._tag !== "Member" ||
    actor.workspaceId !== rule.workspaceId ||
    isImpersonated(actor.via)
  ) {
    return yield* MissingPermission.make({ permission: schedulePosts });
  }
  if (!actor.permissions.includes(schedulePosts) && actor.userId !== rule.starter.userId) {
    return yield* MissingPermission.make({ permission: schedulePosts });
  }

  return actor;
});

/** The rule, still open to change, or why not. */
const open = (s: RuleState, ruleId: FollowUpRuleId) =>
  Effect.gen(function* () {
    if (s._tag !== "Kept") return yield* FollowUpRuleNotFound.make({ ruleId });

    return s;
  });

const ended = (rule: Kept, ruleId: FollowUpRuleId) =>
  rule.status._tag === "Ended"
    ? RuleAlreadyEnded.make({ ruleId, reason: rule.status.reason })
    : undefined;

/** A rule's reply: where it is and its approval. */
export const standingOfRule = (s: RuleState | ReadonlyArray<RuleState>) => {
  const rule = "_tag" in s ? s : s[0];
  return rule?._tag === "Kept"
    ? { status: rule.status, approval: rule.approval }
    : { status: { _tag: "Active" as const }, approval: { _tag: "NotNeeded" as const } };
};

/**
 * A follow-up rule: what it sends under the posts it follows (a comment, a
 * repost, or both), when (enough likes, or a while after a post went
 * live), who started it, its approval, and whether it acts.
 */
export class FollowUpRule extends Domain.Aggregate(
  "FollowUpRule",
  {
    id: FollowUpRuleId,
    state: RuleState,
    initial: { _tag: "Absent" },
    events: [FollowUpRuleStarted, FollowUpRuleChanged],
    commands: [
      PauseFollowUpRule,
      ResumeFollowUpRule,
      ApproveFollowUpRule,
      StopFollowUpRule,
      EndFollowUpRule,
    ],
    keyOf: (command) => command.ruleId,
    decide: {
      PauseFollowUpRule: Effect.fn(function* (s, cmd) {
        const rule = yield* open(s, cmd.ruleId);
        yield* mayManage(rule);
        const refused = ended(rule, cmd.ruleId);
        if (refused !== undefined) return yield* refused;

        return rule.status._tag === "Paused" ? [] : [FollowUpRulePaused.make()];
      }),
      ResumeFollowUpRule: Effect.fn(function* (s, cmd) {
        const rule = yield* open(s, cmd.ruleId);
        yield* mayManage(rule);
        const refused = ended(rule, cmd.ruleId);
        if (refused !== undefined) return yield* refused;

        return rule.status._tag === "Active" ? [] : [FollowUpRuleResumed.make()];
      }),
      ApproveFollowUpRule: Effect.fn(function* (s, cmd) {
        const rule = yield* open(s, cmd.ruleId);
        const actor = yield* CurrentActor;
        if (
          actor._tag !== "Member" ||
          actor.workspaceId !== rule.workspaceId ||
          !actor.permissions.includes(approvePosts) ||
          isApplication(actor.via) ||
          isImpersonated(actor.via)
        ) {
          return yield* MissingPermission.make({ permission: approvePosts });
        }
        const refused = ended(rule, cmd.ruleId);
        if (refused !== undefined) return yield* refused;

        return rule.approval._tag === "Approved"
          ? []
          : [FollowUpRuleApproved.make({ by: actor.userId })];
      }),
      StopFollowUpRule: Effect.fn(function* (s, cmd) {
        const rule = yield* open(s, cmd.ruleId);
        yield* mayManage(rule);

        return rule.status._tag === "Ended" ? [] : [FollowUpRuleEnded.make({ reason: "stopped" })];
      }),
      EndFollowUpRule: (s, cmd) =>
        s._tag !== "Kept" || s.status._tag === "Ended"
          ? []
          : [FollowUpRuleEnded.make({ reason: cmd.reason })],
    },
    evolve: {
      FollowUpRuleStarted: (s, e, { at }) => ruleFold.FollowUpRuleStarted(s, e, at),
      FollowUpRuleChanged: (s, e) => ruleFold.FollowUpRuleChanged(s, e),
      FollowUpRulePaused: (s, e, { at }) => ruleFold.FollowUpRulePaused(s, e, at),
      FollowUpRuleResumed: (s, e) => ruleFold.FollowUpRuleResumed(s, e),
      FollowUpRuleApproved: (s, e, { at }) => ruleFold.FollowUpRuleApproved(s, e, at),
      FollowUpRuleEnded: (s, e, { at }) => ruleFold.FollowUpRuleEnded(s, e, at),
    },
    reply: {
      PauseFollowUpRule: standingOfRule,
      ResumeFollowUpRule: standingOfRule,
      ApproveFollowUpRule: standingOfRule,
      StopFollowUpRule: standingOfRule,
    },
  },
  {
    description:
      "A follow-up rule: what it sends under the posts it follows, when, who started it, and its approval.",
  },
) {}
