import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Allowance } from "../Comment/Allowance.external.ts";
import { claimIdOf } from "../Comment/Reply.id.ts";
import { refundsOnFailure } from "../Comment/Reply.ts";
import { PostCommentConfirmed } from "./ConfirmPostComment.command.ts";
import { PostCommentFailed } from "./EndPostComment.command.ts";
import { postCommentOf, Thread } from "./Thread.aggregate.ts";

/** Refunds the outbound message allowance when a top-level post comment never went out. */
export class PostCommentRefund extends Domain.Policy(
  "PostCommentRefund",
  { from: Thread, on: [PostCommentFailed, PostCommentConfirmed] },
  {
    description: "Gives back the outbound message of a top-level post comment that never went out.",
  },
) {}

export const PostCommentRefundLive = PostCommentRefund.toLayer(
  Effect.gen(function* () {
    const threads = yield* Thread;
    const allowance = yield* Allowance;

    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "PostCommentConfirmed" && event.found) return;
      if (event._tag === "PostCommentFailed" && !refundsOnFailure(event.reason)) return;
      const s = yield* threads.get(source);
      const comment = postCommentOf(s, event.replyId);
      if (s._tag !== "Followed" || comment === undefined) return;
      yield* allowance.release({
        claimId: claimIdOf(comment.replyId),
        workspaceId: s.workspaceId,
        at: comment.writtenAt,
      });
    });
  }),
);
