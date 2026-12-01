import { Effect } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import { domainRuntime, sendOnce } from "#api/atoms.ts";
import { InboxApi, inWorkspace } from "#api/domain.ts";

// The inbox model's reviews as the screens read and change them: a
// workspace's latest reviews, one location's, and the commands about one
// review, each sent once with its own command id. A change reads the
// location and the workspace's list again.

/** What reads a workspace's reviews again. */
export const reviewsChanged = (workspaceId: string): readonly string[] => [
  `inbox-reviews:${workspaceId}`,
];

/** The most reviews a page holds: the model's own bound. */
const pageSize = 100;

/** The workspace's latest reviews, of every location, latest first. */
export const latestReviews = Atom.family((workspaceId: string) =>
  domainRuntime
    .atom(
      InboxApi.Client.pipe(
        Effect.flatMap((inbox) =>
          inbox.Reviews({}, { ...inWorkspace(workspaceId), take: pageSize })
        )
      )
    )
    .pipe(Atom.withReactivity(reviewsChanged(workspaceId)))
);

/**
 * One location's reviews, latest first: one page of the most, as Google
 * lets Peal keep a review 29 days.
 */
export const locationReviews = Atom.family((key: string) => {
  const [workspaceId = "", socialAccountId = ""] = key.split(" ");

  return domainRuntime
    .atom(
      InboxApi.Client.pipe(
        Effect.flatMap((inbox) =>
          inbox.Reviews(
            { socialAccountId: SocialAccountId.make(socialAccountId) },
            { ...inWorkspace(workspaceId), take: pageSize }
          )
        )
      )
    )
    .pipe(Atom.withReactivity(reviewsChanged(workspaceId)));
});

/** The key of a location's reviews. */
export const locationKey = (
  workspaceId: string,
  socialAccountId: string
): string => `${workspaceId} ${socialAccountId}`;

/** What every command about a review names. */
interface ReviewCall {
  readonly workspaceId: string;
  readonly reviewId: string;
  readonly commandId?: string;
}

/** Answers a review as its location, in person, sent once. */
export const replyToReview = domainRuntime.fn(
  (input: ReviewCall & { readonly text: string }) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce(
          (commandId) =>
            inbox.ReplyToReview(
              { reviewId: ReviewId.make(input.reviewId), text: input.text },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(reviewsChanged(input.workspaceId)))
);

/** Takes the location's reply off a review, in person. */
export const withdrawReviewReply = domainRuntime.fn((input: ReviewCall) =>
  InboxApi.Client.pipe(
    Effect.flatMap((inbox) =>
      sendOnce(
        (commandId) =>
          inbox.WithdrawReviewReply(
            { reviewId: ReviewId.make(input.reviewId) },
            { ...inWorkspace(input.workspaceId), commandId }
          ),
        input.commandId
      )
    )
  ).pipe(Reactivity.mutation(reviewsChanged(input.workspaceId)))
);

/** Sets a review aside (`archived`: it needs no answer), or brings it back. */
export const archiveReview = domainRuntime.fn(
  (input: ReviewCall & { readonly archived: boolean }) =>
    InboxApi.Client.pipe(
      Effect.flatMap((inbox) =>
        sendOnce((commandId) => {
          const options = { ...inWorkspace(input.workspaceId), commandId };
          const reviewId = ReviewId.make(input.reviewId);

          return input.archived
            ? inbox.ArchiveReview({ reviewId }, options)
            : inbox.OpenReview({ reviewId }, options);
        }, input.commandId)
      )
    ).pipe(Reactivity.mutation(reviewsChanged(input.workspaceId)))
);
