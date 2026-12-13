import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Notices } from "./Notices.ts";
import { Post } from "./Post.aggregate.ts";
import { TargetSettled } from "./TargetSettled.event.ts";

/**
 * Whenever a target's round ends failed, tell its author and the members
 * who may act, once per target and round.
 */
export class Noticing extends Domain.Policy(
  "Noticing",
  { from: Post, on: [TargetSettled] },
  {
    description:
      "Tells a post's author and the members who may act that it did not go out on a social account.",
  },
) {}

export const NoticingLive = Noticing.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const notices = yield* Notices;

    return Effect.fn(function* ({ source, event }) {
      if (event.settlement._tag !== "Failed") return;
      const post = yield* posts.get(source);
      if (post._tag !== "Created") return;
      const target = post.targets.find((each) => each.targetId === event.targetId);
      if (target === undefined) return;
      yield* notices.failed({
        noticeId: `publishing:settled:${event.targetId}:${event.round}`,
        workspaceId: post.workspaceId,
        authorId: post.authorId,
        postId: source.id,
        socialAccountId: target.socialAccountId,
        reason: event.settlement.reason,
      });
    });
  }),
);
