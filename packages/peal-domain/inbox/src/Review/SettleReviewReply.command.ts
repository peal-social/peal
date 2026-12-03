import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ReplyId } from "../Comment/Reply.id.ts";
import { ReviewReplyFailed, ReviewReplySent } from "./EndReviewReply.command.ts";
import { ReviewId } from "./Review.id.ts";

/**
 * Settle a reply in doubt by what Google shows: the location's reply is
 * its text, trimmed (`shown`), or it is not (failed `notSent`). Sent by
 * `ReviewCheck` an hour on, or by the server's reviews sweep from a read of
 * the location, with `readStartedAt` the instant that read began: only a
 * read that began after the reply was left in doubt may settle it. Never
 * refused; anything else records nothing.
 */
export class SettleReviewReply extends Domain.Command(
  "SettleReviewReply",
  {
    input: {
      reviewId: ReviewId,
      replyId: ReplyId,
      shown: Schema.Boolean,
      readStartedAt: Schema.DateTimeUtc,
    },
    events: [ReviewReplySent, ReviewReplyFailed],
  },
  { description: "Settles a reply to a review that was in doubt, by what the location shows." },
) {}
