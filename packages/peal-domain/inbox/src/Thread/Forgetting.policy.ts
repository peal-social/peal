import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CommentStore } from "../Comment/CommentStore.ts";
import { CommentsExpired } from "./ExpireComments.command.ts";
import { Thread } from "./Thread.aggregate.ts";

/**
 * Whenever a thread's comments expire, have the store forget what they say
 * and who wrote them. Forgetting again forgets nothing more, so this is safe
 * to run twice.
 */
export class Forgetting extends Domain.Policy(
  "Forgetting",
  { from: Thread, on: [CommentsExpired] },
  {
    description:
      "Forgets what a thread's comments say once the platform's bound on keeping passed unread.",
  },
) {}

export const ForgettingLive = Forgetting.toLayer(
  Effect.gen(function* () {
    const store = yield* CommentStore;

    return Effect.fn(function* ({ source, envelope }) {
      yield* store.expire(source.id, envelope.at);
    });
  }),
);
