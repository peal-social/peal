import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Standing } from "../Comment/Facts.context.ts";
import { ReplyId } from "../Comment/Reply.id.ts";
import { ReplyEmpty } from "../Comment/ReplyEmpty.rejection.ts";
import { ReplyTooLong } from "../Comment/ReplyTooLong.rejection.ts";
import { ReviewId } from "./Review.id.ts";
import { ReviewLookup } from "./ReviewLookup.middleware.ts";
import { ReviewWithdrawalPending } from "./ReviewWithdrawalPending.rejection.ts";

/** The longest reply Google takes to a review: 4,096 bytes, in UTF-8 (the v4 ReviewReply reference, read 2026-11-14). */
export const maxReviewReplyBytes = 4_096;

/**
 * A member wrote a reply to a review, on its way: `ReviewDelivery` sends
 * it. The first event of a review's history carries where it lives.
 */
export class ReviewReplyWritten extends Domain.Event("ReviewReplyWritten", {
  replyId: ReplyId,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  text: Schema.String,
  authorId: UserId,
}) {}

/** No review of the caller's workspace has this id. */
export class ReviewNotFound extends Domain.Rejection(
  "ReviewNotFound",
  { reviewId: ReviewId },
  { httpApiStatus: 404, description: "No review of this workspace has this id." },
) {}

/** Google no longer shows the review. */
export class ReviewGone extends Domain.Rejection(
  "ReviewGone",
  { reviewId: ReviewId },
  { httpApiStatus: 409, description: "The platform no longer shows this review." },
) {}

/** A reply to the review is on its way or in doubt: one at a time. */
export class ReviewReplyPending extends Domain.Rejection(
  "ReviewReplyPending",
  { replyId: ReplyId },
  { httpApiStatus: 409, description: "A reply to this review is on its way or being checked." },
) {}

/** The location's social account cannot reply now: reconnect it, or this server does not reply there. */
export class ReviewReplyUnavailable extends Domain.Rejection(
  "ReviewReplyUnavailable",
  { standing: Standing },
  { httpApiStatus: 409, description: "The social account cannot reply to reviews now." },
) {}

/**
 * Answer a review as its location. Only a member in person may (never an
 * API key, an application or staff acting as them): Google's policies
 * forbid automated or triggered replies without the user's prior, specific
 * and express consent. A reply to a review claims no outbound message (the
 * owner's decision of the old server).
 */
export class ReplyToReview extends Domain.Command(
  "ReplyToReview",
  {
    middleware: [Session, Audited, ReviewLookup],
    input: { reviewId: ReviewId, text: Schema.String },
    events: [ReviewReplyWritten],
    rejects: [
      MissingPermission,
      PersonRequired,
      ReviewNotFound,
      ReviewGone,
      ReviewReplyUnavailable,
      ReplyEmpty,
      ReplyTooLong,
      ReviewReplyPending,
      ReviewWithdrawalPending,
    ],
    reply: { replyId: ReplyId },
  },
  {
    description:
      "Answers a review as its location, in person only. Google keeps one reply a review: a new one replaces the last, and waits for a withdrawal on its way. Needs inbox:reply.",
  },
) {}

