import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Comment } from "./Comment.aggregate.ts";
import { HandOverPrivateReply } from "./HandOverPrivateReply.command.ts";
import { strandedAfter } from "./HandOverReply.command.ts";
import { PrivateDelivery } from "./PrivateDelivery.saga.ts";
import { PrivateReplyWritten } from "./ReplyPrivately.command.ts";

/** Whenever a private reply is written, send it, and arm its hour, as `Dispatch` does for a public one. */
export class PrivateDispatch extends Domain.Policy(
  "PrivateDispatch",
  { from: Comment, on: [PrivateReplyWritten] },
  {
    description:
      "Starts sending each private reply written, and arms the hour after which an unstarted one fails.",
  },
) {}

export const PrivateDispatchLive = PrivateDispatch.toLayer(
  Effect.gen(function* () {
    const comments = yield* Comment;
    const deliveries = yield* PrivateDelivery;

    return Effect.fn(function* ({ source, event }) {
      yield* deliveries.start(event.replyId, { commentId: source.id, replyId: event.replyId });
      yield* comments.schedule(
        HandOverPrivateReply.make({ commentId: source.id, replyId: event.replyId }),
        {
          after: strandedAfter,
          commandId: `handover:${event.replyId}`,
        },
      );
    });
  }),
);
