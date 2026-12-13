import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Gate } from "../Gate.external.ts";
import { Comment } from "./Comment.aggregate.ts";
import { EndCommentReaction, type ReactionOutcome } from "./EndCommentReaction.command.ts";
import { CommentReactionRequested } from "./ReactToComment.command.ts";

/** Asks the platform through the social account's gate to like or unlike a comment. */
export class CommentReaction extends Domain.Policy(
  "CommentReaction",
  { from: Comment, on: [CommentReactionRequested] },
  { description: "Asks the platform to like or unlike a comment and records its answer." },
) {}

export const CommentReactionLive = CommentReaction.toLayer(
  Effect.gen(function* () {
    const comments = yield* Comment;
    const gate = yield* Gate;

    return Effect.fn(function* ({ source, event }) {
      const outcome = yield* gate
        .reactComment({
          socialAccountId: event.socialAccountId,
          commentId: source.id,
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
      yield* comments.send(
        EndCommentReaction.make({ commentId: source.id, action: event.action, outcome }),
      );
    });
  }),
);
