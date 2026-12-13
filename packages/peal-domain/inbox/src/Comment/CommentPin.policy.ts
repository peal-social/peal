import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Gate } from "../Gate.external.ts";
import { Comment } from "./Comment.aggregate.ts";
import { EndPin, type PinOutcome } from "./EndPin.command.ts";
import { CommentPinRequested } from "./PinComment.command.ts";

/** Asks the platform through the social account's gate to pin or unpin a comment. */
export class CommentPin extends Domain.Policy(
  "CommentPin",
  { from: Comment, on: [CommentPinRequested] },
  { description: "Asks the platform to pin or unpin a comment and records its answer." },
) {}

export const CommentPinLive = CommentPin.toLayer(
  Effect.gen(function* () {
    const comments = yield* Comment;
    const gate = yield* Gate;

    return Effect.fn(function* ({ source, event }) {
      const outcome = yield* gate
        .pinComment({
          socialAccountId: event.socialAccountId,
          commentId: source.id,
          action: event.action,
        })
        .pipe(
          Effect.as<PinOutcome>({ _tag: "Done" }),
          Effect.catchTag("ReplyRefused", (refused) =>
            Effect.succeed<PinOutcome>({ _tag: "Failed", reason: refused.reason }),
          ),
          Effect.catchDefect(() =>
            Effect.succeed<PinOutcome>({ _tag: "Failed", reason: "platformUnavailable" }),
          ),
        );
      yield* comments.send(EndPin.make({ commentId: source.id, action: event.action, outcome }));
    });
  }),
);
