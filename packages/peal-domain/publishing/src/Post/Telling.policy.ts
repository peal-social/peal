import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Post } from "./Post.aggregate.ts";
import { TargetSettled } from "./TargetSettled.event.ts";
import { Webhooks } from "./Webhooks.ts";

/**
 * Whenever a target's round settles, tell the workspace's webhook
 * endpoints, keyed by the event (`<stream>:<seq>`), so a second run
 * publishes nothing more.
 */
export class Telling extends Domain.Policy(
  "Telling",
  { from: Post, on: [TargetSettled] },
  {
    description:
      "Tells the workspace's webhook endpoints how a post's round ended on each social account.",
  },
) {}

export const TellingLive = Telling.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const webhooks = yield* Webhooks;

    return Effect.fn(function* ({ source, event, envelope }) {
      const post = yield* posts.get(source);
      if (post._tag !== "Created") return;
      const target = post.targets.find((each) => each.targetId === event.targetId);
      if (target === undefined) return;
      yield* webhooks.settled({
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: post.workspaceId,
        occurredAt: envelope.at,
        postId: source.id,
        targetId: target.targetId,
        socialAccountId: target.socialAccountId,
        round: event.round,
        parts: {
          count: post.content.parts.length,
          live: target.liveParts.filter((part) => part.round === event.round).length,
        },
        settlement: event.settlement,
      });
    });
  }),
);
