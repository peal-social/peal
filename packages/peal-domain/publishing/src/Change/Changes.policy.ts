import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Post } from "../Post/Post.aggregate.ts";
import { ChangeTarget } from "./ChangeTarget.saga.ts";
import { ChangeRequested } from "./UnpublishTarget.command.ts";

/**
 * Whenever a member asks to change a live target, start its run. A run is
 * keyed by the change, so a policy that runs twice starts it once.
 */
export class Changes extends Domain.Policy(
  "Changes",
  { from: Post, on: [ChangeRequested] },
  { description: "Starts the run that deletes or edits a live post on one social account." },
) {}

export const ChangesLive = Changes.toLayer(
  Effect.gen(function* () {
    const changes = yield* ChangeTarget;

    return Effect.fn(function* ({ source, event }) {
      yield* changes.start(event.changeId, {
        postId: source.id,
        targetId: event.targetId,
        changeId: event.changeId,
      });
    });
  }),
);
