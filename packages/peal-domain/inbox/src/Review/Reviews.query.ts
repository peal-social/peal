import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { memberActing } from "../Acting.ts";
import { Reply } from "../Comment/Reply.ts";
import { defaultPageSize, InvalidCursor, maxPageSize, parseCursor } from "../Page.ts";
import { readInbox } from "../Permissions.ts";
import { Platform } from "../Platform.ts";
import { Review, type ReviewState, Withdrawal } from "./Review.aggregate.ts";
import { ReviewId } from "./Review.id.ts";
import { RecommendationType, ReviewStatus, ReviewStore } from "./ReviewStore.ts";

/**
 * A review on its workspace's list: what the platform gave (who wrote it,
 * the stars or recommendation polarity, the text, how many photos, its
 * `updatedAt`, the location/page reply) and what the workspace did (Peal's
 * replies, whether it was set aside, the last withdrawal), and whether it
 * still waits.
 */
export const ReviewRow = Schema.Struct({
  reviewId: ReviewId,
  socialAccountId: SocialAccountId,
  platform: Schema.optionalKey(Platform),
  platformReviewId: Schema.optionalKey(Schema.String),
  reviewer: Schema.NullOr(Schema.String),
  stars: Schema.NullOr(Schema.Int),
  recommendationType: RecommendationType.pipe(Schema.NullOr, Schema.optionalKey),
  text: Schema.String,
  photos: Schema.Int,
  updatedAt: Schema.DateTimeUtc,
  locationReply: Schema.NullOr(Schema.String),
  replies: Schema.Array(Reply),
  archived: Schema.Boolean,
  withdrawal: Schema.NullOr(Withdrawal),
  /** Nobody answered it (the location's reply, or one of Peal's on its way, sent or in doubt) nor set it aside. */
  waiting: Schema.Boolean,
});
export type ReviewRow = typeof ReviewRow.Type;

const ms = DateTime.toEpochMillis;

/** Whether a review still waits: no reply shown or on its way since the last withdrawal, and not set aside. */
export const waitingOf = (s: ReviewState, locationReply: string | null): boolean => {
  if (s._tag === "Known" && s.archived === true) return false;
  if (locationReply !== null) return false;
  if (s._tag !== "Known") return true;
  const withdrawnAt = s.withdrawal?._tag === "Done" ? ms(s.withdrawal.at) : null;
  // A reply taken off since it was written answers nothing any more.
  return !s.replies.some(
    (reply) =>
      reply.status._tag !== "Failed" && (withdrawnAt === null || ms(reply.writtenAt) > withdrawnAt),
  );
};

/**
 * The reviews of the caller's workspace's business locations and Facebook
 * Pages, latest `updatedAt` first: every one, filtered by account,
 * platform, rating range, reply presence, or status, or the single review
 * `reviewId` names.
 */
export class Reviews extends Domain.Query(
  "Reviews",
  {
    input: {
      socialAccountId: Schema.optionalKey(SocialAccountId),
      reviewId: Schema.optionalKey(ReviewId),
      platform: Schema.optionalKey(Platform),
      minRating: Schema.optionalKey(Schema.Int),
      maxRating: Schema.optionalKey(Schema.Int),
      hasReply: Schema.optionalKey(Schema.Boolean),
      status: Schema.optionalKey(ReviewStatus),
    },
    success: ReviewRow,
    paged: true,
    middleware: [Session],
    rejects: [MissingPermission, InvalidCursor],
  },
  {
    description:
      "Lists the reviews of the workspace's business locations and Facebook Pages from the last 29 days, latest first: who wrote each, the stars or recommendation polarity, the text, the location reply, Peal's replies, and whether it waits. Filters by social account, platform, rating range, reply state, status, or reads one review. Needs inbox:read.",
  },
) {}

export const ReviewsLive = Reviews.toLayer(
  Effect.gen(function* () {
    const store = yield* ReviewStore;
    const reviews = yield* Review;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberActing(readInbox);
      if (actor._tag !== "Member") return yield* MissingPermission.make({ permission: readInbox });
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* InvalidCursor.make();
      const listed = yield* store.page(actor.workspaceId, input, { after, take: page.take });
      const entries = yield* Effect.forEach(
        listed.entries,
        (fact) =>
          Effect.map(reviews.get(fact.reviewId), (s): ReviewRow => {
            const own =
              s._tag === "Known" && s.workspaceId === actor.workspaceId
                ? s
                : ({ _tag: "Absent" } as const);
            return {
              reviewId: fact.reviewId,
              socialAccountId: fact.socialAccountId,
              platform: fact.platform ?? "googleBusiness",
              platformReviewId: fact.platformReviewId,
              reviewer: fact.reviewer,
              stars: fact.stars,
              recommendationType: fact.recommendationType ?? null,
              text: fact.text,
              photos: fact.photos,
              updatedAt: fact.updatedAt,
              locationReply: fact.locationReply,
              replies: own._tag === "Known" ? own.replies : [],
              archived: own._tag === "Known" && own.archived === true,
              withdrawal: own._tag === "Known" ? (own.withdrawal ?? null) : null,
              waiting: waitingOf(own, fact.locationReply),
            };
          }),
        { concurrency: 8 },
      );

      return { entries, cursor: listed.cursor };
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
