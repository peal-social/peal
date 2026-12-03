import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { FollowUpRule } from "./FollowUpRule.aggregate.ts";
import { FollowUpRuleNotFound } from "./FollowUpRuleNotFound.rejection.ts";
import { ruleFold, RuleState } from "./RuleState.ts";

/**
 * A follow-up rule as its workspace's members read it: what it follows,
 * what it sends and when, who started it, its approval, and whether it
 * acts.
 */
export class RuleDetails extends Domain.View(
  "RuleDetails",
  {
    from: [FollowUpRule],
    key: FollowUpRule,
    middleware: [Session],
    rejects: [MissingPermission, FollowUpRuleNotFound],
    state: RuleState,
    initial: { _tag: "Absent" },
    evolve: {
      FollowUpRuleStarted: (s, e, { at }) => ruleFold.FollowUpRuleStarted(s, e, at),
      FollowUpRuleChanged: (s, e) => ruleFold.FollowUpRuleChanged(s, e),
      FollowUpRulePaused: (s, e, { at }) => ruleFold.FollowUpRulePaused(s, e, at),
      FollowUpRuleResumed: (s, e) => ruleFold.FollowUpRuleResumed(s, e),
      FollowUpRuleApproved: (s, e, { at }) => ruleFold.FollowUpRuleApproved(s, e, at),
      FollowUpRuleEnded: (s, e, { at }) => ruleFold.FollowUpRuleEnded(s, e, at),
    },
  },
  {
    description:
      "A follow-up rule: the post or social account it follows, its comment, whether it reposts, its trigger, its approval and whether it acts. Needs post:read.",
  },
) {}

/** A member of the rule's workspace with post:read; a rule never started is not found. */
export const RuleDetailsLive = RuleDetails.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Kept")
        return yield* FollowUpRuleNotFound.make({ ruleId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
