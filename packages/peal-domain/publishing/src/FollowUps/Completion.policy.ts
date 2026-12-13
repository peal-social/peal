import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Post } from "../Post/Post.aggregate.ts";
import { FollowUpCancelled } from "./CancelFollowUp.command.ts";
import { FollowUpExpired } from "./CheckFollowUp.command.ts";
import { FollowUpCallEnded } from "./EndFollowUpCall.command.ts";
import { FollowUp } from "./FollowUp.aggregate.ts";
import { followUpIdOf } from "./FollowUp.id.ts";
import { FollowUpRule } from "./FollowUpRule.aggregate.ts";
import { isOver } from "./FollowUpState.ts";
import { kindsOf } from "./RuleState.ts";
import { EndFollowUpRule } from "./StopFollowUpRule.command.ts";

/**
 * Whenever a follow-up of a post's rule is over, end the rule `completed`
 * once its post has nothing left to publish and every follow-up it may
 * have armed on the post's targets is over: the post is free for another
 * rule. It reads the post's targets and one follow-up per target and
 * kind, never a list.
 */
export class Completion extends Domain.Policy(
  "Completion",
  { from: FollowUp, on: [FollowUpCallEnded, FollowUpExpired, FollowUpCancelled] },
  { description: "Ends a post's follow-up rule once everything it armed on the post is over." },
) {}

export const CompletionLive = Completion.toLayer(
  Effect.gen(function* () {
    const followUps = yield* FollowUp;
    const rules = yield* FollowUpRule;
    const posts = yield* Post;

    return Effect.fn(function* ({ source }) {
      const followUp = yield* followUps.get(source);
      if (followUp._tag !== "Kept" || !isOver(followUp.status)) return;
      const rule = yield* rules.get(FollowUpRule.ref(followUp.ruleId));
      if (rule._tag !== "Kept" || rule.status._tag === "Ended" || rule.scope._tag !== "Post")
        return;
      const post = yield* posts.get(Post.ref(rule.scope.postId));
      if (post._tag !== "Created" || post.status._tag !== "Finished") return;
      for (const target of post.targets) {
        for (const kind of kindsOf(rule)) {
          const each = yield* followUps.get(FollowUp.ref(followUpIdOf(target.targetId, kind)));
          if (each._tag === "Kept" && !isOver(each.status)) return;
        }
      }
      yield* rules.send(EndFollowUpRule.make({ ruleId: followUp.ruleId, reason: "completed" }));
    });
  }),
);
