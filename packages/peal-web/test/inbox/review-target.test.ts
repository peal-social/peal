import { describe, expect, it } from "@effect/vitest";
import { DateTime } from "effect";
import { ReplyId } from "peal-domain-inbox/Comment/Reply.id";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import type { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

import { replyChoice } from "#inbox/composer-choice.ts";
import {
  hasLocationReply,
  replyPending,
  replyStatusOf,
  reviewTargetOf,
} from "#inbox/review-target.ts";

// Synthetic ids and text only.

const at = (iso: string) => DateTime.makeUnsafe(iso);

const reviewOf = (
  key: string,
  waiting: boolean,
  updatedAt: string,
  over: Partial<ReviewRow> = {}
): ReviewRow => ({
  archived: false,
  locationReply: null,
  photos: 0,
  replies: [],
  reviewId: ReviewId.make(`location-1/review-${key}`),
  reviewer: `Synthetic reviewer ${key}`,
  socialAccountId: SocialAccountId.make("location-1"),
  stars: 4,
  text: "Synthetic review.",
  updatedAt: at(updatedAt),
  waiting,
  withdrawal: null,
  ...over,
});

// Latest first, as the model lists them.
const latest = reviewOf("3", true, "2026-11-14T10:00:00Z");
const waiting = reviewOf("2", true, "2026-11-13T10:00:00Z");
const answered = reviewOf("1", false, "2026-11-12T10:00:00Z");

const reply = (
  status: ReviewRow["replies"][number]["status"],
  writtenAt = "2026-11-14T11:00:00Z"
): ReviewRow["replies"][number] => ({
  authorId: null,
  automationId: null,
  replyId: ReplyId.make("location-1/review-3#1"),
  status,
  text: "Thank you!",
  writtenAt: at(writtenAt),
});

describe("whom the review composer answers", () => {
  it("answers the oldest review still waiting until the member chooses one", () => {
    expect(reviewTargetOf([latest, waiting, answered], null)).toBe(waiting);
    expect(
      reviewTargetOf(
        [latest, waiting, answered],
        replyChoice(answered.reviewId)
      )
    ).toBe(answered);
  });

  it("answers the latest when none waits, and nothing without reviews", () => {
    expect(reviewTargetOf([answered], null)).toBe(answered);
    expect(reviewTargetOf([], null)).toBeUndefined();
  });
});

describe("where a reply from Peal stands", () => {
  it("as the model holds it, and withdrawn once the location's reply was taken off after it", () => {
    const sent = reply({
      _tag: "Sent",
      at: at("2026-11-14T11:01:00Z"),
      permalink: null,
      platformReplyId: null,
    });

    expect(replyStatusOf(latest, sent)).toBe("sent");
    expect(
      replyStatusOf(
        {
          ...latest,
          withdrawal: { _tag: "Done", at: at("2026-11-14T12:00:00Z") },
        },
        sent
      )
    ).toBe("withdrawn");
    expect(
      replyStatusOf(latest, reply({ _tag: "Pending", attemptedAt: null }))
    ).toBe("sending");
  });

  it("holds the composer while one is on its way or in doubt", () => {
    expect(replyPending(latest)).toBeFalsy();
    expect(
      replyPending({
        ...latest,
        replies: [
          reply({
            _tag: "Unconfirmed",
            at: at("2026-11-14T11:01:00Z"),
            reason: "noResponse",
          }),
        ],
      })
    ).toBeTruthy();
    expect(
      hasLocationReply({ ...latest, locationReply: "Thanks" })
    ).toBeTruthy();
  });
});
