import {
  deleteReplyAccountsLocationsReviews,
  getAccountsLocationsReviews,
  listAccountsLocationsReviews,
  updateReplyAccountsLocationsReviews,
} from "@distilled.cloud/gcp/mybusiness_v4";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  type InboxAdapter,
  InboxRefused,
  type ReadReview,
  type Sending,
  type ReviewCalls,
} from "../../Inbox/InboxPlatforms.ts";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { type Failed, google } from "../Google/Gcp.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { locationPath } from "./GoogleBusinessAdapter.ts";

// A Business Profile location's reviews, from the old server's reader
// (`engagement/infrastructure/platforms/google-business/` on main), through
// the SDK (`mybusiness_v4`'s `accounts.locations.reviews`, each method read
// 2026-11-14): listed the latest changed first, 50 a page, ten pages a
// read; answered with `updateReply`, which creates the location's reply or
// replaces it, so setting it again shows it once; read back one at a time
// to settle a reply left in doubt. Peal keeps the reviewer's name only
// (none for an anonymous one), and counts the photos.

export const reviewsPageSize = 50;
export const reviewsPagesPerRead = 10;

const ratings: ReadonlyMap<string, number> = new Map([
  ["ONE", 1],
  ["TWO", 2],
  ["THREE", 3],
  ["FOUR", 4],
  ["FIVE", 5],
]);

// Decoded one by one, so a review Peal cannot read is passed over and the read is not complete.
const ReviewJson = Schema.Struct({
  name: Schema.String,
  comment: Schema.optional(Schema.String),
  starRating: Schema.optional(Schema.String),
  updateTime: Schema.String,
  reviewMediaItems: Schema.Unknown.pipe(Schema.Array, Schema.optional),
  reviewer: Schema.optional(
    Schema.Struct({
      displayName: Schema.optional(Schema.String),
      isAnonymous: Schema.optional(Schema.Boolean),
    }),
  ),
  reviewReply: Schema.optional(Schema.Struct({ comment: Schema.optional(Schema.String) })),
});
const decodeReview = Schema.decodeUnknownOption(ReviewJson);

/** A review as the inbox keeps it, when it is the location's and has a rating and a time Peal reads. */
const readingOf = (location: string, review: typeof ReviewJson.Type): Option.Option<ReadReview> => {
  const stars = ratings.get(review.starRating ?? "");
  const updatedAt = DateTime.make(review.updateTime);
  if (
    !review.name.startsWith(`${location}/reviews/`) ||
    stars === undefined ||
    Option.isNone(updatedAt)
  )
    return Option.none();
  return Option.some({
    platformReviewId: review.name,
    reviewer: review.reviewer?.isAnonymous === true ? null : (review.reviewer?.displayName ?? null),
    stars,
    text: review.comment ?? "",
    photos: review.reviewMediaItems?.length ?? 0,
    updatedAt: DateTime.toUtc(updatedAt.value),
    locationReply: review.reviewReply?.comment ?? null,
  });
};

/** Google's refusal, by status and its envelope's name: the token, a rate, the review or location gone, or another. */
const kindOf = (failed: Extract<Failed, { readonly _tag: "Answered" }>) => {
  if (failed.status >= 500) return "unavailable" as const;
  if ((failed.status === 401 && failed.own) || failed.name === "UNAUTHENTICATED")
    return "token" as const;
  if (failed.status === 429 || failed.name === "RESOURCE_EXHAUSTED") return "rateLimited" as const;
  if (failed.status === 403 || failed.name === "PERMISSION_DENIED") return "permission" as const;
  return failed.status === 404 || failed.name === "NOT_FOUND"
    ? ("gone" as const)
    : ("refused" as const);
};

export const googleBusinessInbox = Effect.gen(function* () {
  const http = yield* PlatformHttp;
  const sdk =
    (secret: Secret) =>
    <A, E extends { readonly _tag: string }, R>(call: Effect.Effect<A, E, R>) =>
      call.pipe(google(secret.accessToken), Effect.provideService(PlatformHttp, http));
  const locationOf = (secret: Secret) => {
    const id = secret.account?.id ?? "";
    return locationPath.test(id) ? id : null;
  };

  const readReviews: ReviewCalls["read"] = ({ secret }) =>
    Effect.gen(function* () {
      const location = locationOf(secret);
      if (location === null) return { _tag: "PutOff", until: null } as const;
      const reviews: Array<ReadReview> = [];
      let passedOver = false;
      let listedAny = false;
      let counted: number | undefined;
      let pageToken: string | undefined;
      for (let page = 0; page < reviewsPagesPerRead; page += 1) {
        const listed = yield* listAccountsLocationsReviews({
          parent: location,
          pageSize: reviewsPageSize,
          orderBy: "updateTime desc",
          ...(pageToken === undefined ? {} : { pageToken }),
        }).pipe(sdk(secret), Effect.result);
        if (listed._tag === "Failure") {
          const failed = listed.failure;
          if (failed._tag !== "Answered") return { _tag: "PutOff", until: null } as const;
          const kind = kindOf(failed);
          if (kind === "token") return yield* InboxRefused.make({ reason: "reconnectNeeded" });
          let until: DateTime.Utc | null = null;
          if (kind === "rateLimited" && failed.retryAfterMillis !== null) {
            const now = yield* DateTime.now;
            until = DateTime.addDuration(now, Duration.millis(failed.retryAfterMillis));
          }
          // The project's quota (zero until Google gives access), the location gone or no longer managed: the read waits.
          return { _tag: "PutOff", until } as const;
        }
        if (page === 0) counted = listed.success.totalReviewCount;
        for (const raw of listed.success.reviews ?? []) {
          listedAny = true;
          const review = Option.flatMap(decodeReview(raw), (parsed) => readingOf(location, parsed));
          if (Option.isSome(review)) reviews.push(review.value);
          else passedOver = true;
        }
        pageToken = listed.success.nextPageToken === "" ? undefined : listed.success.nextPageToken;
        if (pageToken === undefined) {
          // An answer that lists none proves the location has none only when Google counts none:
          // otherwise it may be a passing fault, and a complete read would forget every review kept.
          return {
            _tag: "Read",
            complete: !passedOver && (listedAny || counted === 0),
            reviews,
          } as const;
        }
      }

      return { _tag: "Read", complete: false, reviews } as const;
    });

  /** Sets the location's reply (`updateReply`): made or replaced, so sending it again shows it once. */
  const replyToReview: ReviewCalls["reply"] = ({ secret, platformReviewId, text }) =>
    Effect.gen(function* () {
      const location = locationOf(secret);
      if (location === null || !platformReviewId.startsWith(`${location}/reviews/`)) {
        return yield* InboxRefused.make({ reason: "reviewGone" });
      }
      const set = yield* updateReplyAccountsLocationsReviews({
        name: platformReviewId,
        comment: text,
      }).pipe(sdk(secret), Effect.result);
      if (set._tag === "Success")
        return {
          _tag: "Sent",
          platformReplyId: `${platformReviewId}/reply`,
          permalink: null,
        } satisfies Sending;
      const failed = set.failure;
      if (failed._tag === "NoAnswer") {
        return failed.noAnswer.sent === "unsent"
          ? yield* InboxRefused.make({ reason: "platformUnavailable" })
          : ({ _tag: "Unconfirmed", reason: "noResponse" } satisfies Sending);
      }
      // Set, and answered in a shape Peal cannot read, or Google failed on the reply itself: it may be set.
      if (failed._tag === "Unreadable")
        return { _tag: "Unconfirmed", reason: "noResponse" } satisfies Sending;
      return yield* Match.value(kindOf(failed)).pipe(
        Match.literalsExhaustive({
          unavailable: () => Effect.succeed<Sending>({ _tag: "Unconfirmed", reason: "noResponse" }),
          token: () => Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" })),
          rateLimited: () => Effect.fail(InboxRefused.make({ reason: "rateLimited" })),
          gone: () => Effect.fail(InboxRefused.make({ reason: "reviewGone" })),
          // A location the user no longer manages, or one Google takes no reply for (unverified): never the token's.
          permission: () => Effect.fail(InboxRefused.make({ reason: "refused" })),
          refused: () => Effect.fail(InboxRefused.make({ reason: "refused" })),
        }),
      );
    });

  /** Reads one review back: the location's reply is the text, trimmed, or is not; a review gone shows none. */
  const findReviewReply: ReviewCalls["findReply"] = ({ secret, platformReviewId, text }) =>
    getAccountsLocationsReviews({ name: platformReviewId }).pipe(
      sdk(secret),
      Effect.map((review) =>
        (review.reviewReply?.comment ?? "").trim() === text.trim()
          ? ("Shown" as const)
          : ("NotShown" as const),
      ),
      Effect.catch((failed: Failed) =>
        Effect.succeed(
          failed._tag === "Answered" && kindOf(failed) === "gone"
            ? ("NotShown" as const)
            : ("Unknown" as const),
        ),
      ),
    );

  /**
   * Deletes the location's reply to a review (`deleteReply`): Google keeps
   * one a review, so a second call changes nothing more, and a reply, or a
   * review, already gone is done. No answer is the platform unavailable;
   * asking again is harmless.
   */
  const deleteReviewReply: NonNullable<ReviewCalls["deleteReply"]> = ({
    secret,
    platformReviewId,
  }) =>
    Effect.gen(function* () {
      const location = locationOf(secret);
      if (location === null || !platformReviewId.startsWith(`${location}/reviews/`)) {
        return yield* InboxRefused.make({ reason: "reviewGone" });
      }
      const removed = yield* deleteReplyAccountsLocationsReviews({ name: platformReviewId }).pipe(
        sdk(secret),
        Effect.result,
      );
      if (removed._tag === "Success") return;
      const failed = removed.failure;
      if (failed._tag === "NoAnswer" || failed._tag === "Unreadable")
        return yield* InboxRefused.make({ reason: "platformUnavailable" });
      return yield* Match.value(kindOf(failed)).pipe(
        Match.literalsExhaustive({
          gone: () => Effect.void,
          unavailable: () => Effect.fail(InboxRefused.make({ reason: "platformUnavailable" })),
          token: () => Effect.fail(InboxRefused.make({ reason: "reconnectNeeded" })),
          rateLimited: () => Effect.fail(InboxRefused.make({ reason: "rateLimited" })),
          permission: () => Effect.fail(InboxRefused.make({ reason: "refused" })),
          refused: () => Effect.fail(InboxRefused.make({ reason: "refused" })),
        }),
      );
    });

  const adapter = {
    reviews: {
      read: readReviews,
      reply: replyToReview,
      findReply: findReviewReply,
      deleteReply: deleteReviewReply,
    },
  } satisfies InboxAdapter;
  return adapter;
});
