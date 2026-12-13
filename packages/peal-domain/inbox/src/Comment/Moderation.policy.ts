import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Gate } from "../Gate.external.ts";
import { Comment } from "./Comment.aggregate.ts";
import { EndModeration, type ModerationOutcome } from "./EndModeration.command.ts";
import { ModerationRequested } from "./ModerateComment.command.ts";

/**
 * Whenever a member asks to hide, show again or delete a comment, ask the
 * platform through the social account's gate and record its answer. Each
 * action sets a state on the platform, so a policy that runs twice asks
 * twice and changes nothing more; a call that broke is a failure the
 * member may ask again after.
 */
export class Moderation extends Domain.Policy(
  "Moderation",
  { from: Comment, on: [ModerationRequested] },
  {
    description:
      "Asks the platform to hide, show again or delete a comment, and records its answer.",
  },
) {}

export const ModerationLive = Moderation.toLayer(
  Effect.gen(function* () {
    const comments = yield* Comment;
    const gate = yield* Gate;

    return Effect.fn(function* ({ source, event }) {
      const outcome = yield* gate
        .moderate({
          socialAccountId: event.socialAccountId,
          commentId: source.id,
          action: event.action,
        })
        .pipe(
          Effect.as<ModerationOutcome>({ _tag: "Done" }),
          Effect.catchTag("ReplyRefused", (refused) =>
            Effect.succeed<ModerationOutcome>({ _tag: "Failed", reason: refused.reason }),
          ),
          Effect.catchDefect(() =>
            Effect.succeed<ModerationOutcome>({ _tag: "Failed", reason: "platformUnavailable" }),
          ),
        );
      yield* comments.send(
        EndModeration.make({ commentId: source.id, action: event.action, outcome }),
      );
    });
  }),
);
