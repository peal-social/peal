import * as Domain from "@alchemy.run/domain";
import { ReviewId } from "./Review.id.ts";

/**
 * A withdrawal of the location's reply is on its way. Google keeps one
 * reply a review, and the withdrawal takes off whatever reply is there when
 * it runs: a reply written meanwhile could be the one it takes off.
 */
export class ReviewWithdrawalPending extends Domain.Rejection(
  "ReviewWithdrawalPending",
  { reviewId: ReviewId },
  {
    httpApiStatus: 409,
    description: "A withdrawal of the location's reply to this review is on its way.",
  },
) {}
