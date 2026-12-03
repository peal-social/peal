import * as Domain from "@alchemy.run/domain";
import { ReplyId } from "../Comment/Reply.id.ts";
import { Doubt, FailureReason, Outcome } from "../Comment/Reply.ts";
import { ReviewId } from "./Review.id.ts";

/** The location's reply on Google is this one. Other models tell the workspace (`review.replied`). */
export class ReviewReplySent extends Domain.Event("ReviewReplySent", { replyId: ReplyId }) {}

/** A reply to a review never went out. */
export class ReviewReplyFailed extends Domain.Event("ReviewReplyFailed", {
  replyId: ReplyId,
  reason: FailureReason,
}) {}

/**
 * Nobody can tell yet whether a reply to a review went out. Unlike a
 * comment's, no person settles it: Google shows the location's reply, so
 * it is read back an hour on (`ReviewCheck`), or settled by a read of the
 * location that began after it (`SettleReviewReply`).
 */
export class ReviewReplyUnconfirmed extends Domain.Event("ReviewReplyUnconfirmed", {
  replyId: ReplyId,
  reason: Doubt,
}) {}

/** Record how a call with a reply to a review ended. Sent by `ReviewDelivery`; never refused. */
export class EndReviewReply extends Domain.Command(
  "EndReviewReply",
  {
    input: { reviewId: ReviewId, replyId: ReplyId, outcome: Outcome },
    events: [ReviewReplySent, ReviewReplyFailed, ReviewReplyUnconfirmed],
  },
  { description: "Records how a call with a reply to a review ended." },
) {}
