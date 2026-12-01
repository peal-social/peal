import { DateTime } from "effect";
import type { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";

import type { ComposerChoice } from "#inbox/composer-choice.ts";

// Whom a location's one composer answers: a draft stays on its review
// while the reviews are read again (`#inbox/composer-choice.ts`).

/**
 * The review the composer answers: the one the member chose, else the
 * oldest still waiting (the reviews come latest first), else the latest.
 */
export const reviewTargetOf = (
  reviews: readonly ReviewRow[],
  chosen: ComposerChoice | null
): ReviewRow | undefined =>
  reviews.find(({ reviewId }) => reviewId === chosen?.id) ??
  reviews.findLast(({ waiting }) => waiting) ??
  reviews[0];

/** Where a review's reply from Peal stands, as the screen words it. */
export type ReviewReplyStatus =
  | "sending"
  | "sent"
  | "failed"
  | "unconfirmed"
  | "withdrawn";

const statusNames = {
  Failed: "failed",
  Pending: "sending",
  Sent: "sent",
  Unconfirmed: "unconfirmed",
} as const satisfies Record<
  ReviewRow["replies"][number]["status"]["_tag"],
  ReviewReplyStatus
>;

/**
 * Where each of Peal's replies to a review stands: a reply sent before
 * the location's reply was taken off reads as withdrawn.
 */
export const replyStatusOf = (
  review: ReviewRow,
  reply: ReviewRow["replies"][number]
): ReviewReplyStatus => {
  const { withdrawal } = review;

  if (
    withdrawal?._tag === "Done" &&
    reply.status._tag !== "Failed" &&
    DateTime.toEpochMillis(reply.writtenAt) <
      DateTime.toEpochMillis(withdrawal.at)
  ) {
    return "withdrawn";
  }

  return statusNames[reply.status._tag];
};

/** Whether a reply to the review is on its way or in doubt: no other may start. */
export const replyPending = (review: ReviewRow): boolean =>
  review.replies.some(
    ({ status }) => status._tag === "Pending" || status._tag === "Unconfirmed"
  );

/** Whether the location shows a reply Google may take off. */
export const hasLocationReply = (review: ReviewRow): boolean =>
  review.locationReply !== null;
