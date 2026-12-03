import * as Domain from "@alchemy.run/domain";
import { ReplyId } from "../Comment/Reply.id.ts";
import { Call } from "../Comment/StartReply.command.ts";
import { ReviewId } from "./Review.id.ts";

/** A run set out to put the reply on the review, recorded and committed before the call leaves. */
export class ReviewReplyAttempted extends Domain.Event("ReviewReplyAttempted", {
  replyId: ReplyId,
}) {}

/**
 * Ask to call Google with a reply to a review. Sent by `ReviewDelivery`.
 * Never refused: a reply no longer pending, or one an earlier run already
 * set out to send (to be read back), records nothing and answers `Stop`.
 */
export class AttemptReviewReply extends Domain.Command(
  "AttemptReviewReply",
  {
    input: { reviewId: ReviewId, replyId: ReplyId },
    events: [ReviewReplyAttempted],
    reply: { call: Call },
  },
  { description: "Records that a reply to a review is about to be sent." },
) {}
