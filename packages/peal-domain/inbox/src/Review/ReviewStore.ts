import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ReplyId } from "../Comment/Reply.id.ts";
import { afterEnd, cursorOf, newestFirst, type PageEnd } from "../Page.ts";
import { Platform } from "../Platform.ts";
import { ReviewId } from "./Review.id.ts";

/** How long a review is kept from the platform's own `updateTime`, so no version is held 30 days. */
export const reviewsKeptFor = Duration.days(29);

/** Recommendation polarity for platforms like Facebook Pages where reviews may omit numeric star ratings. */
export const RecommendationType = Schema.Literals(["positive", "negative"]);
export type RecommendationType = typeof RecommendationType.Type;

/** Lifecycle status of a review in Peal (`active` or `archived`). */
export const ReviewStatus = Schema.Literals(["active", "archived"]);
export type ReviewStatus = typeof ReviewStatus.Type;

/**
 * A review of a business location or Facebook Page as the platform gave it:
 * who wrote it (their shown name, or none when anonymous), the stars (null
 * for Facebook recommendations without numeric ratings), optional
 * recommendation polarity, the text, `updatedAt`, how many photos (never
 * the photos), and the location/page reply as the platform shows it.
 */
export const ReviewFact = Schema.Struct({
  reviewId: ReviewId,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  platform: Schema.optionalKey(Platform),
  platformReviewId: Schema.String,
  reviewer: Schema.NullOr(Schema.String),
  stars: Schema.NullOr(Schema.Int),
  recommendationType: RecommendationType.pipe(Schema.NullOr, Schema.optionalKey),
  text: Schema.String,
  photos: Schema.Int,
  updatedAt: Schema.DateTimeUtc,
  locationReply: Schema.NullOr(Schema.String),
});
export type ReviewFact = typeof ReviewFact.Type;

/** Which of a workspace's reviews a page holds. */
export interface ReviewFilter {
  readonly socialAccountId?: SocialAccountId;
  readonly reviewId?: ReviewId;
  readonly platform?: Platform;
  readonly minRating?: number;
  readonly maxRating?: number;
  readonly hasReply?: boolean;
  readonly status?: ReviewStatus;
}

/** One read of one location's reviews, as the collector writes it. */
export interface ReviewRead {
  readonly socialAccountId: SocialAccountId;
  /** When the read began: only a read that began after a reply was left in doubt settles it. */
  readonly at: DateTime.Utc;
  /** Whether the listing reached back 29 days, every page read. */
  readonly complete: boolean;
  readonly reviews: ReadonlyArray<ReviewFact>;
}

/** A reply in doubt, as the `ReviewDoubts` projection keeps it: its text, to compare with what Google shows. */
export const Doubt = Schema.Struct({
  reviewId: ReviewId,
  replyId: ReplyId,
  socialAccountId: SocialAccountId,
  text: Schema.String,
  since: Schema.DateTimeUtc,
});
export type Doubt = typeof Doubt.Type;

/**
 * The reviews of the workspace's business locations as Google gave them,
 * outside the model: facts, not decisions. The server's reviews sweep
 * writes it through the social accounts' gate (hourly while a review changed in
 * the last week, six-hourly otherwise; Google's 429 puts a location off as
 * long as `Retry-After` says, an hour at least); the `ReviewLookup`
 * middleware reads it.
 *
 * Its contract, which every implementation keeps:
 *
 * - **Google bounds keeping at 30 days.** A review is kept 29 days from its
 *   own `updateTime`, never from a read, so no version is held 30 days:
 *   `write` keeps none older, and `purge`, run hourly by the sweep, deletes
 *   those that passed it.
 * - **Only a complete read deletes.** A read that did not reach back 29
 *   days deletes nothing it did not see; a complete one deletes the
 *   location's reviews it did not see.
 * - **A read settles replies in doubt.** The sweep compares each doubt of
 *   the location (`doubts`) with the location's reply a read that began
 *   after it found, and sends `SettleReviewReply`.
 * - **Departures delete at once.** `forgetSocialAccount` (a location's social account
 *   left) and `removeWorkspace` delete everything they name.
 * - **Nothing here reaches a log, a trace, an event or a payload**: never
 *   stars nor text, as an event outlives the 29 days.
 */
export class ReviewStore extends Context.Service<
  ReviewStore,
  {
    readonly write: (read: ReviewRead) => Effect.Effect<{
      readonly received: ReadonlyArray<ReviewId>;
    }>;
    readonly facts: (reviewId: ReviewId) => Effect.Effect<Option.Option<ReviewFact>>;
    readonly purge: (now: DateTime.Utc) => Effect.Effect<void>;
    readonly forgetSocialAccount: (socialAccountId: SocialAccountId) => Effect.Effect<void>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
    /** A reply was left in doubt (the `ReviewDoubts` projection). */
    readonly doubt: (doubt: Doubt) => Effect.Effect<void>;
    /** A reply in doubt was settled. */
    readonly settle: (replyId: ReplyId) => Effect.Effect<void>;
    /** The location's replies in doubt. */
    readonly doubts: (socialAccountId: SocialAccountId) => Effect.Effect<ReadonlyArray<Doubt>>;
    /** Google took the location's reply off the review (`Withdrawal`): it shows none until a read finds one. */
    readonly withdrawn: (reviewId: ReviewId) => Effect.Effect<void>;
    /** Marks a review archived or active in the store so list filters stay consistent with the aggregate. */
    readonly setArchived: (reviewId: ReviewId, archived: boolean) => Effect.Effect<void>;
    /** Marks whether Peal has an active reply on the review so `hasReply` filters stay consistent. */
    readonly setReplied: (reviewId: ReviewId, replied: boolean) => Effect.Effect<void>;
    /** One page of a workspace's reviews, latest `updateTime` first, those `filter` keeps. */
    readonly page: (
      workspaceId: WorkspaceId,
      filter: ReviewFilter,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<ReviewFact>>;
  }
>()("Peal/Inbox/ReviewStore") {}

const ms = DateTime.toEpochMillis;

/** The rows of a store in memory. */
export interface ReviewRows {
  readonly reviews: Map<string, ReviewFact>;
  readonly doubts: Map<string, Doubt>;
  readonly archived?: Set<string>;
  readonly replied?: Set<string>;
}

/** A store in memory, for stories and tests, recording what departures asked of it. */
export const memoryReviewStore = (rows: ReviewRows = { reviews: new Map(), doubts: new Map() }) => {
  const archived = rows.archived ?? new Set<string>();
  const replied = rows.replied ?? new Set<string>();
  const calls: Array<string> = [];
  const dropReview = (id: string) => {
    rows.reviews.delete(id);
    archived.delete(id);
    replied.delete(id);
  };
  const layer = Layer.succeed(ReviewStore, {
    write: (read) =>
      Effect.sync(() => {
        const keptSince = ms(read.at) - Duration.toMillis(reviewsKeptFor);
        const seen = new Set<string>();
        const received: Array<ReviewId> = [];
        for (const review of read.reviews) {
          if (ms(review.updatedAt) < keptSince) continue;
          seen.add(review.reviewId);
          if (!rows.reviews.has(review.reviewId)) received.push(review.reviewId);
          rows.reviews.set(review.reviewId, review);
        }
        if (read.complete) {
          for (const [id, review] of rows.reviews) {
            if (review.socialAccountId === read.socialAccountId && !seen.has(id)) dropReview(id);
          }
        }
        return { received };
      }),
    facts: (reviewId) => Effect.sync(() => Option.fromUndefinedOr(rows.reviews.get(reviewId))),
    purge: (now) =>
      Effect.sync(() => {
        const keptSince = ms(now) - Duration.toMillis(reviewsKeptFor);
        for (const [id, review] of rows.reviews)
          if (ms(review.updatedAt) < keptSince) dropReview(id);
      }),
    forgetSocialAccount: (socialAccountId) =>
      Effect.sync(() => {
        calls.push(`forgetSocialAccount:${socialAccountId}`);
        for (const [id, review] of rows.reviews)
          if (review.socialAccountId === socialAccountId) dropReview(id);
        for (const [id, doubt] of rows.doubts)
          if (doubt.socialAccountId === socialAccountId) rows.doubts.delete(id);
      }),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        calls.push(`removeWorkspace:${workspaceId}`);
        for (const [id, review] of rows.reviews) {
          if (review.workspaceId !== workspaceId) continue;
          dropReview(id);
          for (const [replyId, doubt] of rows.doubts)
            if (doubt.reviewId === id) rows.doubts.delete(replyId);
        }
      }),
    doubt: (doubt) => Effect.sync(() => void rows.doubts.set(doubt.replyId, doubt)),
    settle: (replyId) => Effect.sync(() => void rows.doubts.delete(replyId)),
    doubts: (socialAccountId) =>
      Effect.sync(() =>
        [...rows.doubts.values()].filter((doubt) => doubt.socialAccountId === socialAccountId),
      ),
    withdrawn: (reviewId) =>
      Effect.sync(() => {
        const review = rows.reviews.get(reviewId);
        if (review !== undefined) rows.reviews.set(reviewId, { ...review, locationReply: null });
        replied.delete(reviewId);
      }),
    setArchived: (reviewId, isArchived) =>
      Effect.sync(() => {
        if (isArchived) archived.add(reviewId);
        else archived.delete(reviewId);
      }),
    setReplied: (reviewId, isReplied) =>
      Effect.sync(() => {
        if (isReplied) replied.add(reviewId);
        else replied.delete(reviewId);
      }),
    page: (workspaceId, filter, page) =>
      Effect.sync(() => {
        const all = rows.reviews
          .values()
          .filter((review) => {
            if (review.workspaceId !== workspaceId) return false;
            if (
              filter.socialAccountId !== undefined &&
              review.socialAccountId !== filter.socialAccountId
            )
              return false;
            if (filter.reviewId !== undefined && review.reviewId !== filter.reviewId) return false;
            const platform = review.platform ?? "googleBusiness";
            if (filter.platform !== undefined && platform !== filter.platform) return false;
            if (filter.minRating !== undefined) {
              if (review.stars === null || review.stars < filter.minRating) return false;
            }
            if (filter.maxRating !== undefined) {
              if (review.stars === null || review.stars > filter.maxRating) return false;
            }
            if (filter.hasReply !== undefined) {
              const has = review.locationReply !== null || replied.has(review.reviewId);
              if (has !== filter.hasReply) return false;
            }
            if (filter.status !== undefined) {
              const isArchived = archived.has(review.reviewId);
              if ((filter.status === "archived") !== isArchived) return false;
            }
            return true;
          })
          .map((review) => ({ at: review.updatedAt, id: review.reviewId, review }))
          .toArray()
          .sort(newestFirst)
          .filter((entry) =>
            Option.match(page.after, { onNone: () => true, onSome: (end) => afterEnd(end)(entry) }),
          );
        const entries = all.slice(0, page.take);
        const last = entries.at(-1);
        return {
          entries: entries.map((entry) => entry.review),
          cursor: all.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
  });
  return { layer, calls, rows };
};
