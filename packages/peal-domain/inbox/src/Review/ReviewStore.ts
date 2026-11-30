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
import { ReviewId } from "./Review.id.ts";

/** How long a review is kept from Google's own `updateTime`, so no version is held 30 days. */
export const reviewsKeptFor = Duration.days(29);

/**
 * A review of a business location as Google gave it: who wrote it (their
 * shown name, or none when anonymous), the stars, the text, Google's
 * `updateTime`, how many photos (never the photos), and the location's
 * reply as Google shows it.
 */
export const ReviewFact = Schema.Struct({
  reviewId: ReviewId,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  platformReviewId: Schema.String,
  reviewer: Schema.NullOr(Schema.String),
  stars: Schema.NullOr(Schema.Int),
  text: Schema.String,
  photos: Schema.Int,
  updatedAt: Schema.DateTimeUtc,
  locationReply: Schema.NullOr(Schema.String),
});
export type ReviewFact = typeof ReviewFact.Type;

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
    readonly write: (read: ReviewRead) => Effect.Effect<void>;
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
  }
>()("Peal/Inbox/ReviewStore") {}

const ms = DateTime.toEpochMillis;

/** The rows of a store in memory. */
export interface ReviewRows {
  readonly reviews: Map<string, ReviewFact>;
  readonly doubts: Map<string, Doubt>;
}

/** A store in memory, for stories and tests, recording what departures asked of it. */
export const memoryReviewStore = (rows: ReviewRows = { reviews: new Map(), doubts: new Map() }) => {
  const calls: Array<string> = [];
  const layer = Layer.succeed(ReviewStore, {
    write: (read) =>
      Effect.sync(() => {
        const keptSince = ms(read.at) - Duration.toMillis(reviewsKeptFor);
        const seen = new Set<string>();
        for (const review of read.reviews) {
          if (ms(review.updatedAt) < keptSince) continue;
          seen.add(review.reviewId);
          rows.reviews.set(review.reviewId, review);
        }
        if (!read.complete) return;
        for (const [id, review] of rows.reviews) {
          if (review.socialAccountId === read.socialAccountId && !seen.has(id)) rows.reviews.delete(id);
        }
      }),
    facts: (reviewId) => Effect.sync(() => Option.fromUndefinedOr(rows.reviews.get(reviewId))),
    purge: (now) =>
      Effect.sync(() => {
        const keptSince = ms(now) - Duration.toMillis(reviewsKeptFor);
        for (const [id, review] of rows.reviews) if (ms(review.updatedAt) < keptSince) rows.reviews.delete(id);
      }),
    forgetSocialAccount: (socialAccountId) =>
      Effect.sync(() => {
        calls.push(`forgetSocialAccount:${socialAccountId}`);
        for (const [id, review] of rows.reviews) if (review.socialAccountId === socialAccountId) rows.reviews.delete(id);
        for (const [id, doubt] of rows.doubts) if (doubt.socialAccountId === socialAccountId) rows.doubts.delete(id);
      }),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        calls.push(`removeWorkspace:${workspaceId}`);
        for (const [id, review] of rows.reviews) {
          if (review.workspaceId !== workspaceId) continue;
          rows.reviews.delete(id);
          for (const [replyId, doubt] of rows.doubts) if (doubt.reviewId === id) rows.doubts.delete(replyId);
        }
      }),
    doubt: (doubt) => Effect.sync(() => void rows.doubts.set(doubt.replyId, doubt)),
    settle: (replyId) => Effect.sync(() => void rows.doubts.delete(replyId)),
    doubts: (socialAccountId) =>
      Effect.sync(() => [...rows.doubts.values()].filter((doubt) => doubt.socialAccountId === socialAccountId)),
  });
  return { layer, calls, rows };
};
