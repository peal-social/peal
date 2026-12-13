import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Post } from "./Post.aggregate.ts";
import type { Target } from "./Target.ts";
import { TargetSettled } from "./TargetSettled.event.ts";
import { type WentLive, Watching } from "./Watching.ts";

/** A story, on the platforms that have them: it disappears, so nothing follows or counts it. */
const isStory = (target: Target): boolean =>
  target.options !== undefined && "format" in target.options && target.options.format === "story";

/**
 * Whenever a target's round ends published with a post id on its
 * platform, have the inbox follow its comments and analytics count it. A
 * post confirmed by hand without an id is neither: nothing can be read of it.
 */
export class Watchers extends Domain.Policy(
  "Watchers",
  { from: Post, on: [TargetSettled] },
  {
    description:
      "Has the inbox follow and analytics count a post once it is live on a social account.",
  },
) {}

export const WatchersLive = Watchers.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const watching = yield* Watching;

    return Effect.fn(function* ({ source, event }) {
      const settlement = event.settlement;
      if (settlement._tag !== "Published" || settlement.platformPostId === null) return;
      const post = yield* posts.get(source);
      if (post._tag !== "Created") return;
      const target = post.targets.find((each) => each.targetId === event.targetId);
      if (target === undefined) return;
      const live: WentLive = {
        workspaceId: post.workspaceId,
        socialAccountId: target.socialAccountId,
        postId: source.id,
        targetId: target.targetId,
        platformPostId: settlement.platformPostId,
        permalink: settlement.permalink,
        publishedAt: settlement.publishedAt,
        story: isStory(target),
      };
      yield* watching.follow(live);
      yield* watching.track(live);
    });
  }),
);
