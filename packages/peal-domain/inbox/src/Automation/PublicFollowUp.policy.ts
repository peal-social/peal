import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Comment, privateReplyOf } from "../Comment/Comment.aggregate.ts";
import { PrivateReplySent } from "../Comment/EndPrivateReply.command.ts";
import { WriteAutomatedPublicReply } from "../Comment/WriteAutomatedPublicReply.command.ts";

/**
 * Whenever an automated private reply (`after_dm` policy) is confirmed sent,
 * queue its paired public comment reply via `WriteAutomatedPublicReply`.
 * If the DM failed or stays unconfirmed, `PrivateReplySent` never fires and
 * no public reply is written.
 */
export class PublicFollowUp extends Domain.Policy(
  "PublicFollowUp",
  { from: Comment, on: [PrivateReplySent] },
  {
    description:
      "Queues the follow-up public comment reply once an after_dm automation's private reply succeeds.",
  },
) {}

export const PublicFollowUpLive = PublicFollowUp.toLayer(
  Effect.gen(function* () {
    const comments = yield* Comment;

    return Effect.fn(function* ({ source, event }) {
      const state = yield* comments.get(source);
      const priv = privateReplyOf(state, event.replyId);
      if (
        priv === undefined ||
        priv.automationId === null ||
        priv.followUpReplyText === undefined
      ) {
        return;
      }
      yield* comments
        .send(
          WriteAutomatedPublicReply.make({
            commentId: source.id,
            sourcePrivateReplyId: event.replyId,
            automationId: priv.automationId,
          }),
          { commandId: `followup:${source.id}:${event.replyId}` },
        )
        .pipe(Effect.catchTag("CommandIdReused", () => Effect.void));
    });
  }),
);
