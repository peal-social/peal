import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { BoostFailed } from "../Boost/BoostFailed.event.ts";
import { BoostCompleted } from "../Boost/CompleteBoost.command.ts";
import { BoostStopped } from "../Boost/StopBoost.command.ts";
import { Posts } from "./Posts.external.ts";

/**
 * Whenever a boost is over for good, let its post go: publishing may then
 * delete or change it again. A release the post never held does nothing,
 * so a policy that runs twice, or a boost that failed before its hold, is
 * harmless. An unconfirmed boost keeps its hold until a person settles it.
 */
export class Release extends Domain.Policy(
  "Release",
  { from: Boost, on: [BoostFailed, BoostCompleted, BoostStopped] },
  { description: "Lets a boosted post go once its boost is over." },
) {}

export const ReleaseLive = Release.toLayer(
  Effect.gen(function* () {
    const boosts = yield* Boost;
    const posts = yield* Posts;

    return Effect.fn(function* ({ source }) {
      const boost = yield* boosts.get(source);
      if (boost._tag !== "Asked") return;
      // Publishing away for a moment: the policy runs again.
      yield* posts
        .release({
          boostId: source.id,
          workspaceId: boost.order.workspaceId,
          postId: boost.order.postId,
          targetId: boost.order.targetId,
        })
        .pipe(Effect.orDie);
    });
  }),
);
