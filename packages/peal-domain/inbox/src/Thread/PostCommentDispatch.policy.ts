import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { strandedAfter } from "../Comment/HandOverReply.command.ts";
import { PostCommentWritten } from "./CommentOnPost.command.ts";
import { HandOverPostComment } from "./HandOverPostComment.command.ts";
import { PostCommentDelivery } from "./PostCommentDelivery.saga.ts";
import { Thread } from "./Thread.aggregate.ts";

/** Starts sending each top-level post comment and arms its one-hour stranded deadline. */
export class PostCommentDispatch extends Domain.Policy(
  "PostCommentDispatch",
  { from: Thread, on: [PostCommentWritten] },
  {
    description:
      "Starts sending each top-level post comment written, and arms the hour after which an unstarted one fails.",
  },
) {}

export const PostCommentDispatchLive = PostCommentDispatch.toLayer(
  Effect.gen(function* () {
    const threads = yield* Thread;
    const deliveries = yield* PostCommentDelivery;

    return Effect.fn(function* ({ source, event }) {
      yield* deliveries.start(event.replyId, { threadId: source.id, replyId: event.replyId });
      yield* threads.schedule(
        HandOverPostComment.make({ threadId: source.id, replyId: event.replyId }),
        {
          after: strandedAfter,
          commandId: `handover-post-comment:${event.replyId}`,
        },
      );
    });
  }),
);
