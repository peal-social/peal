import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import { ReviewId } from "./Review.id.ts";

/**
 * How long the inbox keeps what it did about a review after the last reply
 * written to it: the store's own bound, as each reply changes the review's
 * `updateTime` on Google.
 */
export const reviewKeptFor = Duration.days(29);

/** What the workspace did about a review is past its keeping: it is removed (`ReviewRetention`). */
export class ReviewExpired extends Domain.Event("ReviewExpired", {}) {}

/**
 * A review's keeping is due. Scheduled by `ReviewDispatch` 29 days after
 * each reply written (and re-armed by `ReviewRetention` when a withdrawal
 * finishes, under command id `expire:<reviewId>`, so a later event moves
 * it). Never refused; a review with a reply on its way or in doubt, or a
 * withdrawal on its way, records nothing.
 */
export class ExpireReview extends Domain.Command(
  "ExpireReview",
  { input: { reviewId: ReviewId }, events: [ReviewExpired] },
  { description: "Removes what the workspace did about a review 29 days after its last reply." },
) {}
