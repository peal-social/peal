import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { type ReactionOutcome } from "../Comment/EndCommentReaction.command.ts";
import { Gate } from "../Gate.external.ts";
import { EndPostReaction } from "./EndPostReaction.command.ts";
import { PostReactionRequested } from "./ReactToPost.command.ts";
import { Thread } from "./Thread.aggregate.ts";

/** Asks the platform through the social account's gate to like or unlike a post. */
export class PostReaction extends Domain.Policy(
  "PostReaction",
  { from: Thread, on: [PostReactionRequested] },
  { description: "Asks the platform to like or unlike a post and records its answer." },
) {}

export const PostReactionLive = PostReaction.toLayer(
  Effect.gen(function* () {
    const threads = yield* Thread;
    const gate = yield* Gate;

    return Effect.fn(function* ({ source, event }) {
      const outcome = yield* gate
        .reactPost({
          socialAccountId: event.socialAccountId,
          threadId: source.id,
          action: event.action,
        })
        .pipe(
          Effect.as<ReactionOutcome>({ _tag: "Done" }),
          Effect.catchTag("ReplyRefused", (refused) =>
            Effect.succeed<ReactionOutcome>({ _tag: "Failed", reason: refused.reason }),
          ),
          Effect.catchDefect(() =>
            Effect.succeed<ReactionOutcome>({ _tag: "Failed", reason: "platformUnavailable" }),
          ),
        );
      yield* threads.send(
        EndPostReaction.make({ threadId: source.id, action: event.action, outcome }),
      );
    });
  }),
);
