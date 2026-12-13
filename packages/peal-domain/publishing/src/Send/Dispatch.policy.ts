import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Post } from "../Post/Post.aggregate.ts";
import { TargetRetried } from "../Post/RetryTarget.command.ts";
import { PublishingStarted } from "../Post/StartPublishing.command.ts";
import { roundIdOf } from "./Round.id.ts";
import { SendTarget } from "./SendTarget.saga.ts";

/**
 * Whenever a post starts publishing, send each of its targets; whenever a
 * member retries one, send its new round. A run is keyed by the target's
 * round, so a policy that runs twice starts each round once.
 */
export class Dispatch extends Domain.Policy(
  "Dispatch",
  { from: Post, on: [PublishingStarted, TargetRetried] },
  {
    description:
      "Starts sending each target of a post whose time came, and each target a member retried.",
  },
) {}

export const DispatchLive = Dispatch.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const sends = yield* SendTarget;

    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "TargetRetried") {
        yield* sends.start(roundIdOf(event.targetId, event.round), {
          postId: source.id,
          targetId: event.targetId,
          round: event.round,
        });
        return;
      }
      const post = yield* posts.get(source);
      if (post._tag !== "Created") return;
      for (const target of post.targets) {
        if (target.status._tag !== "Publishing") continue;
        if (event.targetIds !== undefined && !event.targetIds.includes(target.targetId)) continue;
        yield* sends.start(roundIdOf(target.targetId, target.round), {
          postId: source.id,
          targetId: target.targetId,
          round: target.round,
        });
      }
    });
  }),
);
