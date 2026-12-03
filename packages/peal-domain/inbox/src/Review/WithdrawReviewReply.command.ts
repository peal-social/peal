import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import {
  ReviewNotFound,
  ReviewReplyPending,
  ReviewReplyUnavailable,
} from "./ReplyToReview.command.ts";
import { ReviewId } from "./Review.id.ts";
import { ReviewLookup } from "./ReviewLookup.middleware.ts";

/**
 * A member asked to take the location's reply off a review: `Withdrawal`
 * asks Google. It carries where the review lives, as a review's first
 * event may be this one (a reply written outside Peal).
 */
export class WithdrawalRequested extends Domain.Event("WithdrawalRequested", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
}) {}

/**
 * Take the location's reply off a review, whoever wrote it, in person
 * only, as a reply is. Google keeps one reply a review, so asking while a
 * withdrawal is on its way records nothing; a reply on its way or in doubt
 * must end first.
 */
export class WithdrawReviewReply extends Domain.Command(
  "WithdrawReviewReply",
  {
    middleware: [Session, Audited, ReviewLookup],
    input: { reviewId: ReviewId },
    events: [WithdrawalRequested],
    rejects: [
      MissingPermission,
      PersonRequired,
      ReviewNotFound,
      ReviewReplyUnavailable,
      ReviewReplyPending,
    ],
  },
  {
    description:
      "Takes the location's reply off a review, in person only. Google keeps one reply a review; the next read shows it gone. Needs inbox:reply.",
  },
) {}
