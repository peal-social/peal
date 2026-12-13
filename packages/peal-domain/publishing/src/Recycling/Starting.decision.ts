import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Post } from "../Post/Post.aggregate.ts";
import { PostNotFound } from "../Post/PostNotFound.rejection.ts";
import { keptIn, Queue } from "../Queue/Queue.aggregate.ts";
import { QueueNotFound } from "../Queue/QueueNotFound.rejection.ts";
import { Known } from "../Rules/Known.context.ts";
import { excludedPlatformsOf } from "./Exclusions.ts";
import { isWithinEnding, later, nextDueAfter } from "./Interval.ts";
import { PostNotRecyclable } from "./PostNotRecyclable.rejection.ts";
import { RecyclingEndsTooSoon } from "./RecyclingEndsTooSoon.rejection.ts";
import { RecyclingPlatformNotSupported } from "./RecyclingPlatformNotSupported.rejection.ts";
import { RecyclingRule } from "./RecyclingRule.aggregate.ts";
import { isOccurrence } from "./RecyclingRule.id.ts";
import {
  hasRoomFor,
  maxRulesPerWorkspace,
  RecyclingRules,
  RecyclingRuleCounted,
} from "./RecyclingRules.aggregate.ts";
import { Repeated, SourceTaken } from "./Repeated.aggregate.ts";
import type { RuleState } from "./RuleState.ts";
import { RecyclingRuleExists, RecyclingStarted, StartRecycling } from "./StartRecycling.command.ts";
import { TooManyRecyclingRules } from "./TooManyRecyclingRules.rejection.ts";
import { mayStart, starterOf } from "./Who.ts";

const nextOf = (rule: RuleState | ReadonlyArray<RuleState>) => {
  const s = "_tag" in rule ? rule : rule[0];
  return { nextDueAt: s?._tag === "Kept" ? s.nextDueAt : null };
};

/**
 * Start a rule as one decision across the rule, its source post, the one
 * rule a source has and the workspace's count of rules: the source went
 * out or is on its way and is no occurrence, no other rule repeats it, the
 * workspace keeps fewer than 100, the queue named is its own, and the
 * ending leaves an occurrence to make. The next is due one interval after
 * the source's time, or after now when that passed.
 */
export class Starting extends Domain.Decision(StartRecycling, {
  reads: { rule: RecyclingRule, post: Post, source: Repeated, rules: RecyclingRules, queue: Queue },
  keyOf: (cmd) => ({
    rule: cmd.ruleId,
    post: cmd.postId,
    source: cmd.postId,
    rules: cmd.workspaceId,
    queue: cmd.queueId === null ? [] : [cmd.queueId],
  }),
  decide: Effect.fn(function* ({ rule, post, source, rules, queue }, cmd, { now }) {
    const actor = yield* mayStart(cmd.workspaceId);
    if (rule.state._tag !== "Absent")
      return yield* RecyclingRuleExists.make({ ruleId: cmd.ruleId });
    const s = post.state;
    if (s._tag !== "Created" || s.workspaceId !== cmd.workspaceId)
      return yield* PostNotFound.make({ postId: cmd.postId });
    if (isOccurrence(cmd.postId))
      return yield* PostNotRecyclable.make({ postId: cmd.postId, reason: "occurrence" });
    const status = s.status;
    if (status._tag === "Draft")
      return yield* PostNotRecyclable.make({ postId: cmd.postId, reason: "draft" });
    if (status._tag === "PendingApproval") {
      return yield* PostNotRecyclable.make({ postId: cmd.postId, reason: "awaitingApproval" });
    }
    if (status._tag === "Cancelled")
      return yield* PostNotRecyclable.make({ postId: cmd.postId, reason: "cancelled" });
    const known = yield* Known;
    const excluded = excludedPlatformsOf(s.targets, known.socialAccounts);
    if (excluded.length > 0) {
      return yield* RecyclingPlatformNotSupported.make({
        postId: cmd.postId,
        platforms: excluded,
      });
    }
    if (source.state._tag === "Repeated" && source.state.ruleId !== cmd.ruleId) {
      return yield* PostNotRecyclable.make({ postId: cmd.postId, reason: "repeating" });
    }
    const named = queue[0];
    if (
      cmd.queueId !== null &&
      (named === undefined || keptIn(named.state, cmd.workspaceId) === undefined)
    ) {
      return yield* QueueNotFound.make({ queueId: cmd.queueId });
    }
    if (!hasRoomFor(rules.state.ruleIds, cmd.ruleId)) {
      return yield* TooManyRecyclingRules.make({ maximum: maxRulesPerWorkspace });
    }
    const { at: anchorAt, timeZone } = status.schedule;
    const next = nextDueAfter(cmd.interval, anchorAt, timeZone, later(anchorAt, now));
    if (!isWithinEnding(cmd.ending, timeZone, 2, next))
      return yield* RecyclingEndsTooSoon.make({ firstDueAt: next });

    return [
      rule.record(
        RecyclingStarted.make({
          workspaceId: cmd.workspaceId,
          sourcePostId: cmd.postId,
          anchorAt,
          timeZone,
          interval: cmd.interval,
          ending: cmd.ending,
          variants: cmd.variants,
          queueId: cmd.queueId,
          starter: starterOf(actor),
          nextDueAt: next,
        }),
      ),
      source.record(SourceTaken.make({ ruleId: cmd.ruleId })),
      rules.record(RecyclingRuleCounted.make({ ruleId: cmd.ruleId })),
    ];
  }),
  reply: ({ rule }) => nextOf(rule),
}) {}
