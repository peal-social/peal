import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { Post } from "../Post/Post.aggregate.ts";
import { TargetSettled } from "../Post/TargetSettled.event.ts";
import { Armer } from "./Arming.ts";
import { Followed } from "./Followed.aggregate.ts";
import { FollowUpRule } from "./FollowUpRule.aggregate.ts";
import { scopeKeyOf } from "./FollowUpRule.id.ts";

/**
 * Whenever a target goes live, arm the follow-ups of the rules that cover
 * it: the rule that follows its post, and the rule that follows its
 * social account, when that rule started before the target went live. No scan:
 * each scope's one rule is read by its key. Each follow-up is keyed by
 * target and kind, so a second delivery arms nothing more.
 */
export class FollowUpArming extends Domain.Policy(
  "FollowUpArming",
  { from: Post, on: [TargetSettled] },
  { description: "Arms the follow-ups of the rules that cover a target that went live." },
) {}

export const FollowUpArmingLive = FollowUpArming.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const arm = yield* Armer;
    const followed = yield* Followed;
    const rules = yield* FollowUpRule;

    return Effect.fn(function* ({ source, event }) {
      const settlement = event.settlement;
      if (settlement._tag !== "Published" || settlement.platformPostId === null) return;
      const post = yield* posts.get(source);
      if (post._tag !== "Created") return;
      const target = post.targets.find((each) => each.targetId === event.targetId);
      if (target === undefined) return;
      const now = yield* DateTime.now;
      const live = {
        workspaceId: post.workspaceId,
        postId: source.id,
        targetId: target.targetId,
        socialAccountId: target.socialAccountId,
        platformPostId: settlement.platformPostId,
        liveAt: settlement.publishedAt,
      };
      const scopes = [
        { _tag: "Post" as const, postId: source.id },
        { _tag: "Account" as const, socialAccountId: target.socialAccountId },
      ];
      for (const scope of scopes) {
        const holder = yield* followed.get(Followed.ref(scopeKeyOf(post.workspaceId, scope)));
        if (holder._tag !== "Taken") continue;
        const rule = yield* rules.get(FollowUpRule.ref(holder.ruleId));
        if (rule._tag !== "Kept" || rule.status._tag === "Ended") continue;
        // A social account's rule acts on the posts it publishes after it started.
        if (scope._tag === "Account" && DateTime.isLessThan(settlement.publishedAt, rule.startedAt))
          continue;
        yield* arm(holder.ruleId, rule, live, now);
      }
    });
  }),
);
