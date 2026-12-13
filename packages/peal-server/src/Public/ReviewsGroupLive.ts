import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as Headers from "effect/http/Headers";
import * as Match from "effect/Match";
import {
  IdempotencyKeyReused,
  InvalidCursor,
  ReplyEmpty,
  ReplyTooLong,
  ReviewGone,
  ReviewNotFound,
  ReviewReplyPending,
  ReviewReplyUnavailable,
  ReviewWithdrawalPending,
} from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import {
  defaultReviewPageSize,
  type ReviewOutgoingReplySchema,
  type ReviewSchema,
  type ReviewWithdrawalSchema,
} from "peal-contract/ReviewsGroup";
import type { Reply } from "peal-domain-inbox/Comment/Reply";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import type { Withdrawal } from "peal-domain-inbox/Review/Review.aggregate";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import type { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { answer, atSurface, idempotency, workspaceOf } from "./Domain.ts";

type PublicReview = typeof ReviewSchema.Type;
type PublicReviewReply = typeof ReviewOutgoingReplySchema.Type;
type PublicReviewWithdrawal = typeof ReviewWithdrawalSchema.Type;

const reviewIdPrefix = "rev_";

/** URL-safe public review id (no slashes, compatible with Peal's path spelling rules). */
export const encodePublicReviewId = (reviewId: ReviewId): string =>
  `${reviewIdPrefix}${Buffer.from(reviewId, "utf8").toString("base64url")}`;

/** Resolves a public `{reviewId}` path parameter back into the domain's `ReviewId`. */
export const resolveReviewId = (raw: string): ReviewId => {
  if (raw.startsWith(reviewIdPrefix)) {
    const decoded = Buffer.from(raw.slice(reviewIdPrefix.length), "base64url").toString("utf8");
    if (decoded !== "") return ReviewId.make(decoded);
  }
  return ReviewId.make(raw);
};

const platformReviewIdOf = (row: ReviewRow): string => {
  if (row.platformReviewId !== undefined) return row.platformReviewId;
  const prefix = `${row.socialAccountId}/`;
  return row.reviewId.startsWith(prefix) ? row.reviewId.slice(prefix.length) : row.reviewId;
};

const outgoingReplyOf = (reply: Reply): PublicReviewReply => {
  const { status } = reply;
  let publicStatus: PublicReviewReply["status"];
  if (status._tag === "Pending") {
    publicStatus = "pending";
  } else if (status._tag === "Sent") {
    publicStatus = "sent";
  } else if (status._tag === "Failed") {
    publicStatus = "failed";
  } else {
    publicStatus = "unconfirmed";
  }
  return {
    id: reply.replyId,
    text: reply.text,
    status: publicStatus,
    writtenAt: reply.writtenAt,
    settledAt: status._tag === "Pending" ? null : status.at,
    failureReason: status._tag === "Failed" ? status.reason : null,
    unconfirmedReason: status._tag === "Unconfirmed" ? status.reason : null,
  };
};

const withdrawalOf = (withdrawal: Withdrawal | null): PublicReviewWithdrawal | null =>
  withdrawal === null
    ? null
    : Match.value(withdrawal).pipe(
        Match.withReturnType<PublicReviewWithdrawal>(),
        Match.tagsExhaustive({
          Pending: () => ({ status: "pending", at: null, failureReason: null }),
          Done: (done) => ({ status: "done", at: done.at, failureReason: null }),
          Failed: (failed) => ({ status: "failed", at: failed.at, failureReason: failed.reason }),
        }),
      );

const hasReplyOf = (row: ReviewRow): boolean => {
  if (row.locationReply !== null) return true;
  const withdrawnAt =
    row.withdrawal?._tag === "Done" ? DateTime.toEpochMillis(row.withdrawal.at) : null;
  return row.replies.some(
    (reply) =>
      reply.status._tag !== "Failed" &&
      (withdrawnAt === null || DateTime.toEpochMillis(reply.writtenAt) > withdrawnAt),
  );
};

const reviewOf = (row: ReviewRow): PublicReview => ({
  id: encodePublicReviewId(row.reviewId),
  platformReviewId: platformReviewIdOf(row),
  socialAccountId: row.socialAccountId,
  platform: row.platform === "facebook" ? "facebook" : "googleBusiness",
  reviewer: row.reviewer,
  rating: row.stars,
  recommendationType: row.recommendationType ?? null,
  text: row.text,
  photoCount: row.photos,
  updatedAt: row.updatedAt,
  locationReply: row.locationReply,
  hasReply: hasReplyOf(row),
  status: row.archived ? "archived" : "active",
  waiting: row.waiting,
  replies: row.replies.map(outgoingReplyOf),
  withdrawal: withdrawalOf(row.withdrawal),
});

/**
 * The reviews group (`/api/v1/inbox/reviews`), over the inbox Api in process.
 * Exposes Google Business Profile reviews and Facebook Page ratings &
 * recommendations, including reply delivery, reply withdrawal, and archiving.
 */
export const ReviewsGroupLive = HttpApiBuilder.group(PublicApi, "reviews", (handlers) =>
  Effect.gen(function* () {
    const inbox = yield* InboxApi.Client;

    const commandOptions = <T>(
      workspaceId: string,
      operation: string,
      key: string | undefined,
      requestHeaders: Headers.Headers,
      body: T,
    ) =>
      Effect.map(idempotency(workspaceId, operation, key, body), ({ commandId }) => ({
        headers: atSurface("api", requestHeaders),
        consistency: "strong" as const,
        ...(commandId === undefined ? {} : { commandId }),
      })).pipe(Effect.withSpan("commandOptions"));

    const loadReview = Effect.fn(function* (reviewId: ReviewId, apiHeaders: Headers.Headers) {
      const page = yield* inbox
        .Reviews({ reviewId }, { headers: apiHeaders, take: 1 })
        .pipe(answer({}));
      const row = page.entries[0];
      if (row === undefined) {
        return yield* ReviewNotFound.make({ reviewId: encodePublicReviewId(reviewId) });
      }

      return row;
    });

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const page = yield* inbox
            .Reviews(
              {
                ...(query.socialAccountId === undefined
                  ? {}
                  : { socialAccountId: SocialAccountId.make(query.socialAccountId) }),
                ...(query.platform === undefined ? {} : { platform: query.platform }),
                ...(query.minRating === undefined ? {} : { minRating: query.minRating }),
                ...(query.maxRating === undefined ? {} : { maxRating: query.maxRating }),
                ...(query.hasReply === undefined ? {} : { hasReply: query.hasReply === "true" }),
                ...(query.status === undefined ? {} : { status: query.status }),
              },
              {
                headers: apiHeaders,
                take: query.limit ?? defaultReviewPageSize,
                ...(query.cursor === undefined ? {} : { after: query.cursor }),
              },
            )
            .pipe(answer({ InvalidCursor }));

          return {
            items: page.entries.map(reviewOf),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const reviewId = resolveReviewId(params.reviewId);
          const row = yield* loadReview(reviewId, apiHeaders);

          return reviewOf(row);
        }),
      )
      .handle(
        "reply",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const reviewId = resolveReviewId(params.reviewId);
          const { reply } = yield* inbox
            .ReplyToReview(
              { reviewId, text: payload.text },
              yield* commandOptions(
                workspaceId,
                "reviews.reply",
                headers["idempotency-key"],
                request.headers,
                { reviewId, text: payload.text },
              ),
            )
            .pipe(
              answer({
                ReviewNotFound: () => ReviewNotFound.make({ reviewId: params.reviewId }),
                ReviewGone: () => ReviewGone.make({ reviewId: params.reviewId }),
                ReviewReplyUnavailable,
                ReplyEmpty,
                ReplyTooLong,
                ReviewReplyPending,
                ReviewWithdrawalPending: () =>
                  ReviewWithdrawalPending.make({ reviewId: params.reviewId }),
                CommandIdReused: () => IdempotencyKeyReused.make({}),
              }),
            );
          const row = yield* loadReview(reviewId, apiHeaders).pipe(Effect.option);

          const found =
            row._tag === "Some"
              ? row.value.replies.find((each) => each.replyId === reply.replyId)
              : undefined;
          return {
            reviewId: encodePublicReviewId(reviewId),
            replyId: reply.replyId,
            status: found === undefined ? ("pending" as const) : outgoingReplyOf(found).status,
          };
        }),
      )
      .handle(
        "deleteReply",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const reviewId = resolveReviewId(params.reviewId);
          yield* inbox
            .WithdrawReviewReply(
              { reviewId },
              yield* commandOptions(
                workspaceId,
                "reviews.deleteReply",
                headers["idempotency-key"],
                request.headers,
                { reviewId },
              ),
            )
            .pipe(
              answer({
                ReviewNotFound: () => ReviewNotFound.make({ reviewId: params.reviewId }),
                ReviewReplyUnavailable,
                ReviewReplyPending,
                CommandIdReused: () => IdempotencyKeyReused.make({}),
              }),
            );
          const row = yield* loadReview(reviewId, apiHeaders).pipe(Effect.option);

          const mapped = row._tag === "Some" ? withdrawalOf(row.value.withdrawal) : null;
          return {
            reviewId: encodePublicReviewId(reviewId),
            status: mapped?.status ?? ("pending" as const),
            failureReason: mapped?.failureReason ?? null,
          };
        }),
      )
      .handle(
        "archive",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const reviewId = resolveReviewId(params.reviewId);
          yield* inbox
            .ArchiveReview(
              { reviewId },
              yield* commandOptions(
                workspaceId,
                "reviews.archive",
                headers["idempotency-key"],
                request.headers,
                { reviewId },
              ),
            )
            .pipe(
              answer({
                ReviewNotFound: () => ReviewNotFound.make({ reviewId: params.reviewId }),
                CommandIdReused: () => IdempotencyKeyReused.make({}),
              }),
            );
          const row = yield* loadReview(reviewId, apiHeaders);

          return reviewOf(row);
        }),
      )
      .handle(
        "reopen",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const apiHeaders = atSurface("api", request.headers);
          const reviewId = resolveReviewId(params.reviewId);
          yield* inbox
            .OpenReview(
              { reviewId },
              yield* commandOptions(
                workspaceId,
                "reviews.reopen",
                headers["idempotency-key"],
                request.headers,
                { reviewId },
              ),
            )
            .pipe(
              answer({
                ReviewNotFound: () => ReviewNotFound.make({ reviewId: params.reviewId }),
                CommandIdReused: () => IdempotencyKeyReused.make({}),
              }),
            );
          const row = yield* loadReview(reviewId, apiHeaders);

          return reviewOf(row);
        }),
      );
  }),
);
