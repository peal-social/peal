import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Comment } from "./Comment.aggregate.ts";
import { Delivery } from "./Delivery.saga.ts";
import { HandOverReply, strandedAfter } from "./HandOverReply.command.ts";
import { ReplyWritten } from "./ReplyWritten.event.ts";

/**
 * Whenever a reply is written, send it, and arm its hour: a reply whose
 * call has not started by then fails `stranded`, so it is never sent
 * later. The run is keyed by the reply, so a policy that runs twice sends
 * once; the deadline's command id names the reply, so it is armed once.
 */
export class Dispatch extends Domain.Policy(
  "Dispatch",
  { from: Comment, on: [ReplyWritten] },
  {
    description:
      "Starts sending each reply written, and arms the hour after which an unstarted one fails.",
  },
) {}

export const DispatchLive = Dispatch.toLayer(
  Effect.gen(function* () {
    const comments = yield* Comment;
    const deliveries = yield* Delivery;

    return Effect.fn(function* ({ source, event }) {
      yield* deliveries.start(event.replyId, { commentId: source.id, replyId: event.replyId });
      yield* comments.schedule(
        HandOverReply.make({ commentId: source.id, replyId: event.replyId }),
        {
          after: strandedAfter,
          commandId: `handover:${event.replyId}`,
        },
      );
    });
  }),
);
