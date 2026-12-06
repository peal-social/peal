import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { replyIdOf } from "../src/Comment/Reply.id.ts";
import { ReplyEmpty } from "../src/Comment/ReplyEmpty.rejection.ts";
import { ReplyTooLong } from "../src/Comment/ReplyTooLong.rejection.ts";
import { Gate, ReplyRefused } from "../src/Gate.external.ts";
import { ArchiveReview, ReviewArchived } from "../src/Review/ArchiveReview.command.ts";
import { ReviewReplyAttempted } from "../src/Review/AttemptReviewReply.command.ts";
import {
  ReviewReplyFailed,
  ReviewReplySent,
  ReviewReplyUnconfirmed,
} from "../src/Review/EndReviewReply.command.ts";
import { ReplyWithdrawn, WithdrawalFailed } from "../src/Review/EndWithdrawal.command.ts";
import { OpenReview, ReviewOpened } from "../src/Review/OpenReview.command.ts";
import {
  ReplyToReview,
  ReviewGone,
  ReviewNotFound,
  ReviewReplyPending,
  ReviewReplyUnavailable,
  ReviewReplyWritten,
} from "../src/Review/ReplyToReview.command.ts";
import { Review } from "../src/Review/Review.aggregate.ts";
import { ReviewId } from "../src/Review/Review.id.ts";
import { ReviewDelivery } from "../src/Review/ReviewDelivery.saga.ts";
import { type ReviewFactsValue, ReviewFacts } from "../src/Review/ReviewFacts.context.ts";
import { Reviews } from "../src/Review/Reviews.query.ts";
import { SettleReviewReply } from "../src/Review/SettleReviewReply.command.ts";
import {
  WithdrawalRequested,
  WithdrawReviewReply,
} from "../src/Review/WithdrawReviewReply.command.ts";
import {
  SocialAccountGone,
  ForgetSocialAccount,
} from "../src/SocialAccount/ForgetSocialAccount.command.ts";
import { SocialAccount } from "../src/SocialAccount/SocialAccount.aggregate.ts";
import { EraseWorkspace, WorkspaceErased } from "../src/Workspace/EraseWorkspace.command.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";
import { answerer, as, at, makeStory, otherWs, reader, userId, ws } from "./fixtures.ts";

const { story } = makeStory();
const noon = "2026-11-30T12:00:00Z";
const location = SocialAccountId.make("social-account-location");
const reviewId = ReviewId.make("review-1");
const review = Review.ref(reviewId);
const rr1 = replyIdOf(reviewId, 1);
const text = "Thank you for your kind words!";
/** A member in their own browser session: the only one who may answer a review. */
const inPerson = { _tag: "Session" as const, secondFactor: false };

const shown = (overrides: Partial<Extract<ReviewFactsValue, { _tag: "Known" }>> = {}) =>
  Story.provide(ReviewFacts, {
    _tag: "Known",
    workspaceId: ws,
    socialAccountId: location,
    shown: true,
    replying: "available",
    ...overrides,
  });

const written = () =>
  ReviewReplyWritten.make({
    replyId: rr1,
    workspaceId: ws,
    socialAccountId: location,
    text,
    authorId: userId,
  });
const args = (startedAt = noon) => ({
  socialAccountId: location,
  reviewId,
  replyId: rr1,
  startedAt: at(startedAt),
});

const reply = [
  Story.clock(noon),
  as(answerer, inPerson),
  shown(),
  Story.when(ReplyToReview.make({ reviewId, text })),
  Story.replied({ replyId: rr1 }),
  Story.then(review, written()),
  Story.then(review, ReviewReplyAttempted.make({ replyId: rr1 })),
] as const;

describe("a member answers a review in person", () => {
  it.effect(
    "the reply is recorded before the call, and put on the review; no outbound message is claimed",
    () =>
      story(
        ...reply,
        Story.call(Gate.replyToReview, args()),
        Story.succeed(Gate.replyToReview, { _tag: "Sent" }),
        Story.then(review, ReviewReplySent.make({ replyId: rr1 })),
        Story.saga(ReviewDelivery, rr1, { _tag: "Completed", result: undefined }),
      ),
  );

  it.effect("Google refuses it (an unverified location): it failed", () =>
    story(
      ...reply,
      Story.call(Gate.replyToReview, args()),
      Story.fail(Gate.replyToReview, ReplyRefused.make({ reason: "refused" })),
      Story.then(review, ReviewReplyFailed.make({ replyId: rr1, reason: "refused" })),
    ),
  );

  it.effect("29 days after its last reply, what was done about the review goes", () =>
    story(
      ...reply,
      Story.call(Gate.replyToReview, args()),
      Story.succeed(Gate.replyToReview, { _tag: "Sent" }),
      Story.then(review, ReviewReplySent.make({ replyId: rr1 })),
      Story.advance("29 days"),
      Story.then(review),
      Story.state(review, { _tag: "Absent" }),
    ),
  );

  it.effect(
    "replying again after 29-day DropReview allocates a fresh monotonic reply id and delivers cleanly",
    () => {
      const rrAfterDrop = replyIdOf(reviewId, 5);
      const day29 = "2026-12-29T12:00:00Z";
      return story(
        ...reply,
        Story.call(Gate.replyToReview, args()),
        Story.succeed(Gate.replyToReview, { _tag: "Sent" }),
        Story.then(review, ReviewReplySent.make({ replyId: rr1 })),
        Story.saga(ReviewDelivery, rr1, { _tag: "Completed", result: undefined }),
        Story.advance("29 days"),
        Story.then(review),
        Story.state(review, { _tag: "Absent" }),
        Story.when(ReplyToReview.make({ reviewId, text: "Thanks again!" })),
        Story.replied({ replyId: rrAfterDrop }),
        Story.call(Gate.replyToReview, {
          socialAccountId: location,
          reviewId,
          replyId: rrAfterDrop,
          startedAt: at(day29),
        }),
        Story.succeed(Gate.replyToReview, { _tag: "Sent" }),
        Story.saga(ReviewDelivery, rrAfterDrop, { _tag: "Completed", result: undefined }),
        Story.state(
          review,
          (s) =>
            s._tag === "Known" &&
            s.replies.length === 1 &&
            s.replies[0]?.replyId === rrAfterDrop &&
            s.replies[0]?.status._tag === "Sent",
        ),
        // Expires and drops cleanly a second time 29 days later too.
        Story.advance("29 days"),
        Story.state(review, { _tag: "Absent" }),
      );
    },
  );

  it.effect(
    "archiving a review after 29-day DropReview before replying still allocates a fresh reply id",
    () => {
      const rrAfterDropAndArchive = replyIdOf(reviewId, 5);
      const day29 = "2026-12-29T12:00:00Z";
      return story(
        ...reply,
        Story.call(Gate.replyToReview, args()),
        Story.succeed(Gate.replyToReview, { _tag: "Sent" }),
        Story.then(review, ReviewReplySent.make({ replyId: rr1 })),
        Story.advance("29 days"),
        Story.then(review),
        Story.state(review, { _tag: "Absent" }),
        Story.when(ArchiveReview.make({ reviewId })),
        Story.state(review, (s) => s._tag === "Known" && s.archived === true),
        Story.when(ReplyToReview.make({ reviewId, text: "Reply after archive" })),
        Story.replied({ replyId: rrAfterDropAndArchive }),
        Story.call(Gate.replyToReview, {
          socialAccountId: location,
          reviewId,
          replyId: rrAfterDropAndArchive,
          startedAt: at(day29),
        }),
        Story.succeed(Gate.replyToReview, { _tag: "Sent" }),
        Story.then(review, ReviewReplySent.make({ replyId: rrAfterDropAndArchive })),
        Story.saga(ReviewDelivery, rrAfterDropAndArchive, { _tag: "Completed", result: undefined }),
        Story.state(
          review,
          (s) =>
            s._tag === "Known" &&
            s.replies.length === 1 &&
            s.replies[0]?.replyId === rrAfterDropAndArchive &&
            s.replies[0]?.status._tag === "Sent",
        ),
      );
    },
  );

  it.effect(
    "ExpireReview does not drop a review while a withdrawal is Pending, and expires once withdrawal finishes",
    () =>
      story(
        ...reply,
        Story.call(Gate.replyToReview, args()),
        Story.succeed(Gate.replyToReview, { _tag: "Sent" }),
        Story.then(review, ReviewReplySent.make({ replyId: rr1 })),
        Story.advance("28 days"),
        Story.when(WithdrawReviewReply.make({ reviewId })),
        Story.then(
          review,
          WithdrawalRequested.make({ workspaceId: ws, socialAccountId: location }),
        ),
        // Leave the withdrawal gate call in flight while day 29 expiry fires.
        Story.call("withdraw", Gate.withdrawReviewReply, { socialAccountId: location, reviewId }),
        Story.advance("1 day"),
        Story.then(review),
        Story.state(review, (s) => s._tag === "Known" && s.withdrawal?._tag === "Pending"),
        // Once the withdrawal completes, retention re-arms expiry for 29 days.
        Story.succeed("withdraw", Gate.withdrawReviewReply, {}),
        Story.then(review, ReplyWithdrawn.make()),
        Story.advance("28 days"),
        Story.state(review, (s) => s._tag === "Known" && s.withdrawal?._tag === "Done"),
        Story.advance("1 day"),
        Story.then(review),
        Story.state(review, { _tag: "Absent" }),
      ),
  );

  it.effect(
    "ExpireReview re-arms after a failed withdrawal so the review still expires 29 days later",
    () =>
      story(
        ...reply,
        Story.call(Gate.replyToReview, args()),
        Story.succeed(Gate.replyToReview, { _tag: "Sent" }),
        Story.then(review, ReviewReplySent.make({ replyId: rr1 })),
        Story.advance("28 days"),
        Story.when(WithdrawReviewReply.make({ reviewId })),
        Story.then(
          review,
          WithdrawalRequested.make({ workspaceId: ws, socialAccountId: location }),
        ),
        Story.call("withdraw", Gate.withdrawReviewReply, { socialAccountId: location, reviewId }),
        Story.advance("1 day"),
        Story.then(review),
        Story.state(review, (s) => s._tag === "Known" && s.withdrawal?._tag === "Pending"),
        Story.fail(
          "withdraw",
          Gate.withdrawReviewReply,
          ReplyRefused.make({ reason: "rateLimited" }),
        ),
        Story.then(review, WithdrawalFailed.make({ reason: "rateLimited" })),
        Story.advance("29 days"),
        Story.then(review),
        Story.state(review, { _tag: "Absent" }),
      ),
  );
});

describe("a reply to a review is refused", () => {
  it.effect("from an API key, an application or staff: only a person in their own session", () =>
    story(
      as(answerer, { _tag: "ApiKey", keyId: "key-1" }),
      shown(),
      Story.when(ReplyToReview.make({ reviewId, text })),
      Story.rejected(PersonRequired.make()),
      as(answerer, { _tag: "OAuth", clientId: "client-1" }),
      Story.when(ReplyToReview.make({ reviewId, text })),
      Story.rejected(PersonRequired.make()),
      as(answerer, { _tag: "Session", secondFactor: false, impersonatedBy: userId }),
      Story.when(ReplyToReview.make({ reviewId, text })),
      Story.rejected(MissingPermission.make({ permission: "inbox:reply" })),
    ),
  );

  it.effect(
    "without inbox:reply, for another workspace's review, or one the store does not hold",
    () =>
      story(
        as(reader),
        shown(),
        Story.when(ReplyToReview.make({ reviewId, text })),
        Story.rejected(MissingPermission.make({ permission: "inbox:reply" })),
        as(answerer, inPerson),
        shown({ workspaceId: otherWs }),
        Story.when(ReplyToReview.make({ reviewId, text })),
        Story.rejected(ReviewNotFound.make({ reviewId })),
        Story.provide(ReviewFacts, { _tag: "Unknown" }),
        Story.when(ReplyToReview.make({ reviewId, text })),
        Story.rejected(ReviewNotFound.make({ reviewId })),
      ),
  );

  it.effect("for a review Google no longer shows, or a social account that cannot reply", () =>
    story(
      as(answerer, inPerson),
      shown({ shown: false }),
      Story.when(ReplyToReview.make({ reviewId, text })),
      Story.rejected(ReviewGone.make({ reviewId })),
      shown({ replying: "unsupported" }),
      Story.when(ReplyToReview.make({ reviewId, text })),
      Story.rejected(ReviewReplyUnavailable.make({ standing: "unsupported" })),
    ),
  );

  it.effect("when empty, or past 4,096 bytes in UTF-8", () =>
    story(
      as(answerer, inPerson),
      shown(),
      Story.when(ReplyToReview.make({ reviewId, text: " " })),
      Story.rejected(ReplyEmpty.make()),
      // 2,049 characters of two bytes each.
      Story.when(ReplyToReview.make({ reviewId, text: "é".repeat(2049) })),
      Story.rejected(ReplyTooLong.make({ length: 4098, maximum: 4096 })),
    ),
  );

  it.effect("while another is on its way", () =>
    story(
      Story.clock(noon),
      Story.given(review, written()),
      as(answerer, inPerson),
      shown(),
      Story.when(ReplyToReview.make({ reviewId, text: "Another" })),
      Story.rejected(ReviewReplyPending.make({ replyId: rr1 })),
    ),
  );
});

const runAgain = Story.start(ReviewDelivery, rr1, { reviewId, replyId: rr1 });

describe("a run that stops after the call set out reads the review back", () => {
  it.effect("the reply is there: sent, nothing called again", () =>
    story(
      Story.clock(noon),
      Story.given(review, written(), ReviewReplyAttempted.make({ replyId: rr1 })),
      runAgain,
      Story.call(Gate.findReviewReply, args()),
      Story.succeed(Gate.findReviewReply, { _tag: "Shown" }),
      Story.then(review, ReviewReplySent.make({ replyId: rr1 })),
    ),
  );

  it.effect("the reply is not there: Google replaces a review's reply, so it is sent again", () =>
    story(
      Story.clock(noon),
      Story.given(review, written(), ReviewReplyAttempted.make({ replyId: rr1 })),
      runAgain,
      Story.call(Gate.findReviewReply, args()),
      Story.succeed(Gate.findReviewReply, { _tag: "NotShown" }),
      Story.call(Gate.replyToReview, args()),
      Story.succeed(Gate.replyToReview, { _tag: "Sent" }),
      Story.then(review, ReviewReplySent.make({ replyId: rr1 })),
    ),
  );

  it.effect(
    "the review cannot be read: in doubt, then read back alone an hour on and settled",
    () =>
      story(
        Story.clock(noon),
        Story.given(review, written(), ReviewReplyAttempted.make({ replyId: rr1 })),
        runAgain,
        Story.call(Gate.findReviewReply, args()),
        Story.succeed(Gate.findReviewReply, { _tag: "Unknown" }),
        Story.then(review, ReviewReplyUnconfirmed.make({ replyId: rr1, reason: "interrupted" })),
        Story.advance("59 minutes"),
        Story.then(review),
        Story.advance("1 minute"),
        Story.call("check", Gate.findReviewReply, { replyId: rr1 }),
        Story.succeed("check", Gate.findReviewReply, { _tag: "NotShown" }),
        Story.then(review, ReviewReplyFailed.make({ replyId: rr1, reason: "notSent" })),
      ),
  );
});

describe("a reply in doubt is settled by a read of its location", () => {
  const inDoubt = [
    Story.clock(noon),
    Story.given(
      review,
      written(),
      ReviewReplyAttempted.make({ replyId: rr1 }),
      ReviewReplyUnconfirmed.make({ replyId: rr1, reason: "noResponse" }),
    ),
  ] as const;

  it.effect("a read that began after it shows the reply: sent", () =>
    story(
      ...inDoubt,
      Story.when(
        SettleReviewReply.make({
          reviewId,
          replyId: rr1,
          shown: true,
          readStartedAt: at("2026-11-30T12:05:00Z"),
        }),
      ),
      Story.then(review, ReviewReplySent.make({ replyId: rr1 })),
    ),
  );

  it.effect("a read that began before it settles nothing", () =>
    story(
      ...inDoubt,
      Story.when(
        SettleReviewReply.make({
          reviewId,
          replyId: rr1,
          shown: false,
          readStartedAt: at("2026-11-30T11:59:00Z"),
        }),
      ),
      Story.then(review),
    ),
  );
});

describe("a location's social account leaves", () => {
  it.effect("its reviews are deleted from the store at once", () => {
    const { story, reviewCalls } = makeStory();
    return story(
      Story.when(ForgetSocialAccount.make({ socialAccountId: location })),
      Story.then(
        SocialAccount.ref(location),
        SocialAccountGone.make({ platform: null, threads: [], automations: [] }),
      ),
    ).pipe(
      Effect.tap(() =>
        Effect.sync(() => expect(reviewCalls).toEqual([`forgetSocialAccount:${location}`])),
      ),
    );
  });
});

describe("review filtering, Facebook recommendations, and workspace erasure", () => {
  it.effect(
    "filters by platform, rating range, reply state, and archive status while keeping Facebook recommendations with null rating",
    () => {
      const { story, memory } = makeStory();
      const fbPage = SocialAccountId.make("social-account-fb-page");
      const gbpHigh = ReviewId.make(`${location}/gbp-5`);
      const gbpLow = ReviewId.make(`${location}/gbp-2`);
      const fbRec = ReviewId.make(`${fbPage}/fb-rec-1`);
      memory.reviews.reviews.set(gbpHigh, {
        reviewId: gbpHigh,
        workspaceId: ws,
        socialAccountId: location,
        platform: "googleBusiness",
        platformReviewId: "gbp-5",
        reviewer: "Nora",
        stars: 5,
        recommendationType: null,
        text: "Excellent coffee",
        photos: 1,
        updatedAt: at("2026-11-30T11:00:00Z"),
        locationReply: "Thank you!",
      });
      memory.reviews.reviews.set(gbpLow, {
        reviewId: gbpLow,
        workspaceId: ws,
        socialAccountId: location,
        platform: "googleBusiness",
        platformReviewId: "gbp-2",
        reviewer: "Leo",
        stars: 2,
        recommendationType: null,
        text: "Long wait",
        photos: 0,
        updatedAt: at("2026-11-30T10:00:00Z"),
        locationReply: null,
      });
      memory.reviews.reviews.set(fbRec, {
        reviewId: fbRec,
        workspaceId: ws,
        socialAccountId: fbPage,
        platform: "facebook",
        platformReviewId: "fb-rec-1",
        reviewer: "Sam",
        stars: null,
        recommendationType: "positive",
        text: "Highly recommend!",
        photos: 0,
        updatedAt: at("2026-11-30T12:00:00Z"),
        locationReply: null,
      });
      return story(
        Story.clock(noon),
        as(answerer),
        Story.provide(ReviewFacts, {
          _tag: "Known",
          workspaceId: ws,
          socialAccountId: location,
          shown: true,
          replying: "available",
        }),
        Story.when(ArchiveReview.make({ reviewId: gbpLow })),
        Story.then(
          Review.ref(gbpLow),
          ReviewArchived.make({ workspaceId: ws, socialAccountId: location }),
        ),
        Story.query(Reviews, { platform: "facebook" }, (page) => {
          expect(page.entries.map((r) => [r.reviewId, r.stars, r.recommendationType])).toEqual([
            [fbRec, null, "positive"],
          ]);
        }),
        Story.query(Reviews, { minRating: 4 }, (page) => {
          expect(page.entries.map((r) => r.reviewId)).toEqual([gbpHigh]);
        }),
        Story.query(Reviews, { hasReply: true }, (page) => {
          expect(page.entries.map((r) => r.reviewId)).toEqual([gbpHigh]);
        }),
        Story.query(Reviews, { status: "archived" }, (page) => {
          expect(page.entries.map((r) => r.reviewId)).toEqual([gbpLow]);
        }),
        Story.query(Reviews, { status: "active" }, (page) => {
          expect(page.entries.map((r) => r.reviewId)).toEqual([fbRec, gbpHigh]);
        }),
        Story.when(OpenReview.make({ reviewId: gbpLow })),
        Story.then(Review.ref(gbpLow), ReviewOpened.make()),
        Story.query(Reviews, { status: "archived" }, (page) => {
          expect(page.entries).toEqual([]);
        }),
      );
    },
  );

  it.effect("erasing a workspace wipes all its reviews from the store", () => {
    const { story, memory, reviewCalls } = makeStory();
    const gbpId = ReviewId.make(`${location}/gbp-erase-1`);
    memory.reviews.reviews.set(gbpId, {
      reviewId: gbpId,
      workspaceId: ws,
      socialAccountId: location,
      platform: "googleBusiness",
      platformReviewId: "gbp-erase-1",
      reviewer: "Maya",
      stars: 5,
      recommendationType: null,
      text: "Great!",
      photos: 0,
      updatedAt: at("2026-11-30T11:00:00Z"),
      locationReply: null,
    });
    return story(
      Story.clock(noon),
      Story.when(EraseWorkspace.make({ workspaceId: ws })),
      Story.then(Workspace.ref(ws), WorkspaceErased.make({ socialAccounts: [], automations: [] })),
    ).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          expect(reviewCalls).toContain(`removeWorkspace:${ws}`);
          expect(memory.reviews.reviews.size).toBe(0);
        }),
      ),
    );
  });
});
