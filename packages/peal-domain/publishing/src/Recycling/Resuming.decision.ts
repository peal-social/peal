import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { Post } from "../Post/Post.aggregate.ts";
import { Known } from "../Rules/Known.context.ts";
import { RecyclingChanged } from "./ChangeRecycling.command.ts";
import { excludedPlatformsOf } from "./Exclusions.ts";
import { isWithinEnding, later, nextDueAfter } from "./Interval.ts";
import { PostNotRecyclable } from "./PostNotRecyclable.rejection.ts";
import { RecyclingEndsTooSoon } from "./RecyclingEndsTooSoon.rejection.ts";
import { RecyclingPlatformNotSupported } from "./RecyclingPlatformNotSupported.rejection.ts";
import { RecyclingRule } from "./RecyclingRule.aggregate.ts";
import { RecyclingRuleEnded } from "./RecyclingRuleEnded.rejection.ts";
import { RecyclingRuleNotFound } from "./RecyclingRuleNotFound.rejection.ts";
import {
  hasRoomFor,
  maxRulesPerWorkspace,
  RecyclingRules,
  RecyclingRuleCounted,
} from "./RecyclingRules.aggregate.ts";
import { Repeated, SourceTaken } from "./Repeated.aggregate.ts";
import { RecyclingResumed, ResumeRecycling } from "./ResumeRecycling.command.ts";
import { replyOf } from "./RuleReply.ts";
import { resumableReasons } from "./RuleState.ts";
import { TooManyRecyclingRules } from "./TooManyRecyclingRules.rejection.ts";
import { mayChange } from "./Who.ts";

/**
 * Resume a rule as one decision across the rule, its source's one rule and
 * the workspace's count: an ended rule let both go, so it takes them again,
 * unless another rule repeats its source now or the workspace is full. The
 * next occurrence is due at the time a paused rule had planned, when that
 * is still to come, else at the first due time after now and after its
 * latest one.
 */
export class Resuming extends Domain.Decision(ResumeRecycling, {
  reads: { rule: RecyclingRule, post: Post, source: Repeated, rules: RecyclingRules },
  keyOf: (cmd) => ({
    rule: cmd.ruleId,
    post: cmd.postId,
    source: cmd.postId,
    rules: cmd.workspaceId,
  }),
  decide: Effect.fn(function* ({ rule, post, source, rules }, cmd, { now }) {
    const s = rule.state;
    if (s._tag !== "Kept" || s.workspaceId !== cmd.workspaceId || s.sourcePostId !== cmd.postId) {
      return yield* RecyclingRuleNotFound.make({ ruleId: cmd.ruleId });
    }
    yield* mayChange(s.workspaceId, s.starter);
    const known = yield* Known;
    if (post.state._tag === "Created") {
      const excluded = excludedPlatformsOf(post.state.targets, known.socialAccounts);
      if (excluded.length > 0) {
        return yield* RecyclingPlatformNotSupported.make({
          postId: cmd.postId,
          platforms: excluded,
        });
      }
    }
    const status = s.status;
    const variants = cmd.variants ?? s.variants;
    // An active rule goes on as it is, with the variants given.
    if (status._tag === "Active") {
      return cmd.variants === null
        ? []
        : [rule.record(RecyclingChanged.make({ ending: s.ending, variants: cmd.variants }))];
    }
    if (status._tag === "Ended" && !resumableReasons.includes(status.reason)) {
      return yield* RecyclingRuleEnded.make({ ruleId: cmd.ruleId, reason: status.reason });
    }
    if (source.state._tag === "Repeated" && source.state.ruleId !== cmd.ruleId) {
      return yield* PostNotRecyclable.make({ postId: cmd.postId, reason: "repeating" });
    }
    if (!hasRoomFor(rules.state.ruleIds, cmd.ruleId))
      return yield* TooManyRecyclingRules.make({ maximum: maxRulesPerWorkspace });
    const next =
      status._tag === "Paused" && s.nextDueAt !== null && DateTime.isGreaterThan(s.nextDueAt, now)
        ? s.nextDueAt
        : nextDueAfter(s.interval, s.anchorAt, s.timeZone, later(s.lastDueAt, now));
    if (!isWithinEnding(s.ending, s.timeZone, s.made + 1, next))
      return yield* RecyclingEndsTooSoon.make({ firstDueAt: next });

    return [
      rule.record(RecyclingResumed.make({ nextDueAt: next, variants })),
      ...(source.state._tag === "Free"
        ? [source.record(SourceTaken.make({ ruleId: cmd.ruleId }))]
        : []),
      ...(rules.state.ruleIds.includes(cmd.ruleId)
        ? []
        : [rules.record(RecyclingRuleCounted.make({ ruleId: cmd.ruleId }))]),
    ];
  }),
  reply: ({ rule }) => replyOf(rule),
}) {}
