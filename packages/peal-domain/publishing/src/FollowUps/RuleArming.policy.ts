import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { Post } from "../Post/Post.aggregate.ts";
import { Armer } from "./Arming.ts";
import { FollowUpRule } from "./FollowUpRule.aggregate.ts";
import { FollowUpRuleStarted } from "./StartFollowUpRule.command.ts";

/**
 * Whenever a rule starts on one post, arm its follow-ups on each target of
 * the post already live, within their window. A social account's rule acts on
 * the posts the social account publishes from then on: `FollowUpArming` arms
 * those.
 */
export class RuleArming extends Domain.Policy(
  "RuleArming",
  { from: FollowUpRule, on: [FollowUpRuleStarted] },
  { description: "Arms a new post rule's follow-ups on the targets of its post already live." },
) {}

export const RuleArmingLive = RuleArming.toLayer(
  Effect.gen(function* () {
    const rules = yield* FollowUpRule;
    const posts = yield* Post;
    const arm = yield* Armer;

    return Effect.fn(function* ({ source, event }) {
      if (event.scope._tag !== "Post") return;
      const rule = yield* rules.get(source);
      if (rule._tag !== "Kept" || rule.status._tag === "Ended") return;
      const post = yield* posts.get(Post.ref(event.scope.postId));
      if (post._tag !== "Created" || post.workspaceId !== event.workspaceId) return;
      const now = yield* DateTime.now;
      for (const target of post.targets) {
        const status = target.status;
        if (status._tag !== "Published" || status.platformPostId === null) continue;
        yield* arm(
          source.id,
          rule,
          {
            workspaceId: post.workspaceId,
            postId: event.scope.postId,
            targetId: target.targetId,
            socialAccountId: target.socialAccountId,
            platformPostId: status.platformPostId,
            liveAt: status.publishedAt,
          },
          now,
        );
      }
    });
  }),
);
