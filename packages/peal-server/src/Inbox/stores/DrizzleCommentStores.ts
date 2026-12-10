import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  notInArray,
  sql,
} from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import {
  CommentStore,
  type CommentFact,
  type CommentRow,
} from "peal-domain-inbox/Comment/CommentStore";
import { MentionStore, type MentionFact } from "peal-domain-inbox/Mention/MentionStore";
import { reviewsKeptFor, ReviewStore, type ReviewFact } from "peal-domain-inbox/Review/ReviewStore";
import { type DueRow, ThreadIndex, type ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import { ReviewLocations } from "../ReviewLocations.ts";
import {
  commentMarks,
  comments,
  mentions,
  reviewDoubts,
  reviewLocations,
  reviews,
  threads,
} from "../schema.ts";
import {
  dateOf,
  utcOf,
  utcOrNull,
  dateOrNull,
  afterPage,
  pageOf,
  chunked,
  dedupLast,
  pool,
} from "./DrizzleShared.ts";

export const DrizzleThreadIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    ThreadIndex,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);
      const dueOf = (row: typeof threads.$inferSelect) =>
        ({
          threadId: row.threadId,
          workspaceId: row.workspaceId,
          socialAccountId: row.socialAccountId,
          platform: row.platform,
          postId: row.postId,
          platformPostId: row.platformPostId,
          isAd: row.isAd,
          adId: row.adId,
          publishedAt: utcOf(row.publishedAt),
          nextReadAt: utcOrNull(row.nextReadAt),
        }) as DueRow;
      return {
        follow: (row) =>
          run(
            db
              .insert(threads)
              .values({
                threadId: row.threadId,
                workspaceId: row.workspaceId,
                socialAccountId: row.socialAccountId,
                platform: row.platform,
                postId: row.postId,
                platformPostId: row.platformPostId,
                isAd: row.isAd === true,
                adId: row.adId ?? null,
                publishedAt: dateOf(row.publishedAt),
                nextReadAt: dateOrNull(row.nextReadAt),
              })
              .onConflictDoUpdate({
                target: threads.threadId,
                set: {
                  nextReadAt: dateOrNull(row.nextReadAt),
                  isAd: row.isAd === true,
                  adId: row.adId ?? null,
                },
              }),
          ).pipe(Effect.asVoid),
        reschedule: (threadId, nextReadAt) =>
          run(
            db
              .update(threads)
              .set({ nextReadAt: dateOrNull(nextReadAt) })
              .where(eq(threads.threadId, threadId)),
          ).pipe(Effect.asVoid),
        tagAd: (threadId, adId) =>
          run(
            db.update(threads).set({ isAd: true, adId }).where(eq(threads.threadId, threadId)),
          ).pipe(Effect.asVoid),
        remove: (threadId) =>
          run(db.delete(threads).where(eq(threads.threadId, threadId))).pipe(Effect.asVoid),
        due: (before, limit) =>
          run(
            db
              .select()
              .from(threads)
              .where(and(isNotNull(threads.nextReadAt), lte(threads.nextReadAt, dateOf(before))))
              .orderBy(threads.nextReadAt)
              .limit(limit),
          ).pipe(Effect.map((rows) => rows.map(dueOf))),
        get: (threadId) =>
          run(db.select().from(threads).where(eq(threads.threadId, threadId))).pipe(
            Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), dueOf)),
          ),
        page: (workspaceId, filter, page) =>
          Effect.gen(function* () {
            const waiting = sql`c.shown and c.expired_at is null and not c.from_social_account`;
            const totalCount = sql<number>`(select count(*)::int from inbox.comments c where c.thread_id = "inbox"."threads"."thread_id" and ${waiting})`;
            const openCount = sql<number>`(select count(*)::int from inbox.comments c left join inbox.comment_marks m on m.comment_id = c.comment_id
                    where c.thread_id = "inbox"."threads"."thread_id" and ${waiting}
                    and not coalesce(m.archived, false))`;
            const unansweredCount = sql<number>`(select count(*)::int from inbox.comments c left join inbox.comment_marks m on m.comment_id = c.comment_id
                    where c.thread_id = "inbox"."threads"."thread_id" and ${waiting}
                    and not coalesce(m.answered, false) and not coalesce(m.archived, false)
                    and not exists (select 1 from inbox.comments o where o.thread_id = c.thread_id and o.from_social_account and o.parent_id = c.platform_comment_id))`;
            const lastCommentExpr = sql<
              string | null
            >`(select max(c.written_at) from inbox.comments c where c.thread_id = "inbox"."threads"."thread_id" and ${waiting})`;
            const rows = yield* run(
              db
                .select({
                  thread: threads,
                  comments: totalCount,
                  openComments: openCount,
                  unanswered: unansweredCount,
                  lastCommentAt: lastCommentExpr,
                })
                .from(threads)
                .where(
                  and(
                    eq(threads.workspaceId, workspaceId),
                    ...(filter.status === undefined
                      ? []
                      : [
                          filter.status === "ended"
                            ? isNull(threads.nextReadAt)
                            : isNotNull(threads.nextReadAt),
                        ]),
                    ...(filter.socialAccountId === undefined
                      ? []
                      : [eq(threads.socialAccountId, filter.socialAccountId)]),
                    ...(filter.threadId === undefined
                      ? []
                      : [eq(threads.threadId, filter.threadId)]),
                    ...(filter.postId === undefined ? [] : [eq(threads.postId, filter.postId)]),
                    ...(filter.platformPostId === undefined
                      ? []
                      : [eq(threads.platformPostId, filter.platformPostId)]),
                    ...(filter.platform === undefined
                      ? []
                      : [eq(threads.platform, filter.platform)]),
                    ...(filter.isAd === undefined ? [] : [eq(threads.isAd, filter.isAd)]),
                    ...(filter.adId === undefined ? [] : [eq(threads.adId, filter.adId)]),
                    ...(filter.minComments === undefined
                      ? []
                      : [sql`${totalCount} >= ${filter.minComments}`]),
                    ...(filter.since === undefined
                      ? []
                      : [
                          sql`coalesce(${lastCommentExpr}, ${threads.publishedAt}) >= ${dateOf(filter.since).toISOString()}::timestamptz`,
                        ]),
                    ...(filter.inboxStatus === undefined
                      ? []
                      : [
                          filter.inboxStatus === "open"
                            ? sql`(${openCount} > 0 or (${totalCount} = 0 and ${threads.nextReadAt} is not null))`
                            : sql`(${openCount} = 0 and (${totalCount} > 0 or ${threads.nextReadAt} is null))`,
                        ]),
                    ...(filter.waiting === undefined
                      ? []
                      : [
                          filter.waiting
                            ? sql`${unansweredCount} > 0`
                            : sql`${unansweredCount} = 0`,
                        ]),
                    ...afterPage(threads.publishedAt, threads.threadId, page.after),
                  ),
                )
                .orderBy(desc(threads.publishedAt), desc(threads.threadId))
                .limit(page.take + 1),
            );
            const listed = rows.map(
              ({ thread, comments: count, openComments, unanswered, lastCommentAt }): ThreadRow => {
                const due = dueOf(thread);
                return {
                  threadId: due.threadId,
                  socialAccountId: due.socialAccountId,
                  platform: due.platform,
                  postId: due.postId,
                  platformPostId: due.platformPostId,
                  isAd: due.isAd === true,
                  adId: due.adId ?? null,
                  publishedAt: due.publishedAt,
                  status: due.nextReadAt === null ? "ended" : "reading",
                  comments: count,
                  openComments,
                  unanswered,
                  lastCommentAt:
                    lastCommentAt === null ? null : DateTime.makeUnsafe(new Date(lastCommentAt)),
                };
              },
            );
            return pageOf(listed, page.take, (row) => ({ at: row.publishedAt, id: row.threadId }));
          }),
      };
    }),
  );

const factOf = (row: typeof comments.$inferSelect) =>
  ({
    commentId: row.commentId,
    threadId: row.threadId,
    workspaceId: row.workspaceId,
    socialAccountId: row.socialAccountId,
    platformCommentId: row.platformCommentId,
    parentId: row.parentId,
    author: row.author,
    authorKey: row.authorKey,
    fromSocialAccount: row.fromSocialAccount,
    text: row.text,
    permalink: row.permalink,
    writtenAt: utcOf(row.writtenAt),
    receivedAt: utcOf(row.receivedAt),
    shown: row.shown,
    expiredAt: utcOrNull(row.expiredAt),
  }) as CommentFact;

/** What forgetting a comment leaves: that there was one, never its text or its author. */
const forgotten = { text: "", author: null } as const;

/** The `CommentStore` on `inbox.comments` and `inbox.comment_marks`. */
export const DrizzleCommentStore = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    CommentStore,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);
      return {
        write: (read) =>
          Effect.gen(function* () {
            const receivedAt = dateOf(read.at);
            const batch = dedupLast(read.comments, (comment) => comment.commentId).map(
              (comment) => ({
                commentId: comment.commentId,
                threadId: comment.threadId,
                workspaceId: comment.workspaceId,
                socialAccountId: comment.socialAccountId,
                platformCommentId: comment.platformCommentId,
                parentId: comment.parentId,
                author: comment.author,
                authorKey: comment.authorKey,
                fromSocialAccount: comment.fromSocialAccount,
                text: comment.text,
                permalink: comment.permalink,
                writtenAt: dateOf(comment.writtenAt),
                receivedAt,
                shown: true,
                expiredAt: null,
              }),
            );
            for (const part of chunked(batch)) {
              yield* run(
                db
                  .insert(comments)
                  .values([...part])
                  .onConflictDoUpdate({
                    target: comments.commentId,
                    set: {
                      threadId: sql`excluded.thread_id`,
                      workspaceId: sql`excluded.workspace_id`,
                      socialAccountId: sql`excluded.social_account_id`,
                      platformCommentId: sql`excluded.platform_comment_id`,
                      parentId: sql`excluded.parent_id`,
                      author: sql`excluded.author`,
                      authorKey: sql`excluded.author_key`,
                      fromSocialAccount: sql`excluded.from_social_account`,
                      text: sql`excluded.text`,
                      permalink: sql`excluded.permalink`,
                      writtenAt: sql`excluded.written_at`,
                      shown: sql`excluded.shown`,
                      expiredAt: sql`excluded.expired_at`,
                    },
                  }),
              );
            }
            if (!read.complete) return;
            const seen = read.comments.map((comment) => comment.commentId as string);
            yield* run(
              db
                .update(comments)
                .set({ ...forgotten, shown: false, expiredAt: null })
                .where(
                  and(
                    eq(comments.threadId, read.threadId),
                    eq(comments.shown, true),
                    ...(seen.length === 0 ? [] : [notInArray(comments.commentId, seen)]),
                  ),
                ),
            );
          }),
        retract: (threadId, at) =>
          run(
            db
              .delete(comments)
              .where(and(eq(comments.threadId, threadId), eq(comments.receivedAt, dateOf(at)))),
          ).pipe(Effect.asVoid),
        facts: (ids) =>
          ids.length === 0
            ? Effect.succeed([])
            : run(
                db
                  .select()
                  .from(comments)
                  .where(inArray(comments.commentId, [...ids])),
              ).pipe(Effect.map((rows) => rows.map(factOf))),
        expire: (threadId, at) =>
          run(
            db
              .update(comments)
              .set({ ...forgotten, expiredAt: dateOf(at) })
              .where(
                and(
                  eq(comments.threadId, threadId),
                  eq(comments.shown, true),
                  isNull(comments.expiredAt),
                ),
              ),
          ).pipe(Effect.asVoid),
        forgetSocialAccount: (socialAccountId, boundsKeeping) =>
          boundsKeeping
            ? run(
                db
                  .update(comments)
                  .set({ ...forgotten, shown: false, expiredAt: null })
                  .where(
                    and(eq(comments.socialAccountId, socialAccountId), eq(comments.shown, true)),
                  ),
              ).pipe(Effect.asVoid)
            : Effect.void,
        removeThread: (threadId) =>
          Effect.gen(function* () {
            yield* run(
              db
                .delete(commentMarks)
                .where(
                  inArray(
                    commentMarks.commentId,
                    db
                      .select({ id: comments.commentId })
                      .from(comments)
                      .where(eq(comments.threadId, threadId)),
                  ),
                ),
            );
            yield* run(db.delete(comments).where(eq(comments.threadId, threadId)));
          }),
        removeWorkspace: (workspaceId) =>
          Effect.gen(function* () {
            yield* run(
              db
                .delete(commentMarks)
                .where(
                  inArray(
                    commentMarks.commentId,
                    db
                      .select({ id: comments.commentId })
                      .from(comments)
                      .where(eq(comments.workspaceId, workspaceId)),
                  ),
                ),
            );
            yield* run(db.delete(comments).where(eq(comments.workspaceId, workspaceId)));
          }),
        mark: (commentId, mark) =>
          run(
            db
              .insert(commentMarks)
              .values({ commentId, ...mark })
              .onConflictDoUpdate({ target: commentMarks.commentId, set: mark }),
          ).pipe(Effect.asVoid),
        page: (threadId, page) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select({
                  comment: comments,
                  answered: sql<boolean>`coalesce(${commentMarks.answered}, false) or exists (select 1 from inbox.comments o
                    where o.thread_id = "inbox"."comments"."thread_id" and o.from_social_account and o.parent_id = "inbox"."comments"."platform_comment_id")`,
                  archived: sql<boolean>`coalesce(${commentMarks.archived}, false)`,
                })
                .from(comments)
                .leftJoin(commentMarks, eq(commentMarks.commentId, comments.commentId))
                .where(
                  and(
                    eq(comments.threadId, threadId),
                    ...(page.includeOwn === true ? [] : [eq(comments.fromSocialAccount, false)]),
                    ...afterPage(comments.writtenAt, comments.commentId, page.after),
                  ),
                )
                .orderBy(desc(comments.writtenAt), desc(comments.commentId))
                .limit(page.take + 1),
            );
            const listed = rows.map(({ comment, answered, archived }): CommentRow => {
              const fact = factOf(comment);
              return {
                commentId: fact.commentId,
                platformCommentId: fact.platformCommentId,
                parentId: fact.parentId,
                author: fact.author,
                fromSocialAccount: fact.fromSocialAccount,
                text: fact.text,
                permalink: fact.permalink,
                writtenAt: fact.writtenAt,
                shown: fact.shown,
                expired: fact.expiredAt !== null,
                answered: fact.fromSocialAccount || answered,
                archived,
              };
            });
            return pageOf(listed, page.take, (row) => ({ at: row.writtenAt, id: row.commentId }));
          }),
      };
    }),
  );

const reviewOf = (row: typeof reviews.$inferSelect) =>
  ({
    reviewId: row.reviewId,
    workspaceId: row.workspaceId,
    socialAccountId: row.socialAccountId,
    platform: row.platform,
    platformReviewId: row.platformReviewId,
    reviewer: row.reviewer,
    stars: row.stars,
    recommendationType: row.recommendationType,
    text: row.text,
    photos: row.photos,
    updatedAt: utcOf(row.updatedAt),
    locationReply: row.locationReply,
  }) as ReviewFact;

/** The `ReviewStore` on `inbox.reviews` and `inbox.review_doubts`. */
export const DrizzleReviewStore = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    ReviewStore,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);
      return {
        write: (read) =>
          Effect.gen(function* () {
            const keptSince = DateTime.toEpochMillis(read.at) - Duration.toMillis(reviewsKeptFor);
            const kept = read.reviews.filter(
              (review) => DateTime.toEpochMillis(review.updatedAt) >= keptSince,
            );
            const existingIds = new Set(
              (yield* run(
                db
                  .select({ id: reviews.reviewId })
                  .from(reviews)
                  .where(eq(reviews.socialAccountId, read.socialAccountId)),
              )).map((row) => row.id),
            );
            const received: Array<ReviewFact["reviewId"]> = [];
            for (const review of kept) {
              if (!existingIds.has(review.reviewId)) received.push(review.reviewId);
            }
            const batch = dedupLast(kept, (review) => review.reviewId).map((review) => ({
              reviewId: review.reviewId,
              workspaceId: review.workspaceId,
              socialAccountId: review.socialAccountId,
              platform: review.platform ?? "googleBusiness",
              platformReviewId: review.platformReviewId,
              reviewer: review.reviewer,
              stars: review.stars,
              recommendationType: review.recommendationType ?? null,
              text: review.text,
              photos: review.photos,
              updatedAt: dateOf(review.updatedAt),
              locationReply: review.locationReply,
            }));
            for (const part of chunked(batch)) {
              yield* run(
                db
                  .insert(reviews)
                  .values([...part])
                  .onConflictDoUpdate({
                    target: reviews.reviewId,
                    set: {
                      workspaceId: sql`excluded.workspace_id`,
                      socialAccountId: sql`excluded.social_account_id`,
                      platform: sql`excluded.platform`,
                      platformReviewId: sql`excluded.platform_review_id`,
                      reviewer: sql`excluded.reviewer`,
                      stars: sql`excluded.stars`,
                      recommendationType: sql`excluded.recommendation_type`,
                      text: sql`excluded.text`,
                      photos: sql`excluded.photos`,
                      updatedAt: sql`excluded.updated_at`,
                      locationReply: sql`excluded.location_reply`,
                    },
                  }),
              );
            }
            if (read.complete) {
              const seen = kept.map((review) => review.reviewId as string);
              yield* run(
                db
                  .delete(reviews)
                  .where(
                    and(
                      eq(reviews.socialAccountId, read.socialAccountId),
                      ...(seen.length === 0 ? [] : [notInArray(reviews.reviewId, seen)]),
                    ),
                  ),
              );
            }
            return { received };
          }),
        facts: (reviewId) =>
          run(db.select().from(reviews).where(eq(reviews.reviewId, reviewId))).pipe(
            Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), reviewOf)),
          ),
        purge: (now) =>
          run(
            db
              .delete(reviews)
              .where(
                lt(
                  reviews.updatedAt,
                  new Date(DateTime.toEpochMillis(now) - Duration.toMillis(reviewsKeptFor)),
                ),
              ),
          ).pipe(Effect.asVoid),
        forgetSocialAccount: (socialAccountId) =>
          Effect.gen(function* () {
            yield* run(db.delete(reviews).where(eq(reviews.socialAccountId, socialAccountId)));
            yield* run(
              db.delete(reviewDoubts).where(eq(reviewDoubts.socialAccountId, socialAccountId)),
            );
          }),
        removeWorkspace: (workspaceId) =>
          Effect.gen(function* () {
            yield* run(
              db
                .delete(reviewDoubts)
                .where(
                  inArray(
                    reviewDoubts.reviewId,
                    db
                      .select({ id: reviews.reviewId })
                      .from(reviews)
                      .where(eq(reviews.workspaceId, workspaceId)),
                  ),
                ),
            );
            yield* run(db.delete(reviews).where(eq(reviews.workspaceId, workspaceId)));
          }),
        doubt: (doubt) =>
          run(
            db
              .insert(reviewDoubts)
              .values({ ...doubt, since: dateOf(doubt.since) })
              .onConflictDoNothing({ target: reviewDoubts.replyId }),
          ).pipe(Effect.asVoid),
        settle: (replyId) =>
          run(db.delete(reviewDoubts).where(eq(reviewDoubts.replyId, replyId))).pipe(Effect.asVoid),
        doubts: (socialAccountId) =>
          run(
            db.select().from(reviewDoubts).where(eq(reviewDoubts.socialAccountId, socialAccountId)),
          ).pipe(
            Effect.map((rows) => rows.map((row) => ({ ...row, since: utcOf(row.since) }) as never)),
          ),
        withdrawn: (reviewId) =>
          run(
            db
              .update(reviews)
              .set({ locationReply: null, replied: false })
              .where(eq(reviews.reviewId, reviewId)),
          ).pipe(Effect.asVoid),
        setArchived: (reviewId, archived) =>
          run(db.update(reviews).set({ archived }).where(eq(reviews.reviewId, reviewId))).pipe(
            Effect.asVoid,
          ),
        setReplied: (reviewId, replied) =>
          run(db.update(reviews).set({ replied }).where(eq(reviews.reviewId, reviewId))).pipe(
            Effect.asVoid,
          ),
        page: (workspaceId, filter, page) =>
          run(
            db
              .select()
              .from(reviews)
              .where(
                and(
                  eq(reviews.workspaceId, workspaceId),
                  ...(filter.socialAccountId === undefined
                    ? []
                    : [eq(reviews.socialAccountId, filter.socialAccountId)]),
                  ...(filter.reviewId === undefined ? [] : [eq(reviews.reviewId, filter.reviewId)]),
                  ...(filter.platform === undefined ? [] : [eq(reviews.platform, filter.platform)]),
                  ...(filter.minRating === undefined ? [] : [gte(reviews.stars, filter.minRating)]),
                  ...(filter.maxRating === undefined ? [] : [lte(reviews.stars, filter.maxRating)]),
                  ...(filter.hasReply === undefined
                    ? []
                    : [
                        filter.hasReply
                          ? sql`(${reviews.locationReply} is not null or ${reviews.replied} = true)`
                          : sql`(${reviews.locationReply} is null and ${reviews.replied} = false)`,
                      ]),
                  ...(filter.status === undefined
                    ? []
                    : [eq(reviews.archived, filter.status === "archived")]),
                  ...afterPage(reviews.updatedAt, reviews.reviewId, page.after),
                ),
              )
              .orderBy(desc(reviews.updatedAt), desc(reviews.reviewId))
              .limit(page.take + 1),
          ).pipe(
            Effect.map((rows) =>
              pageOf(rows.map(reviewOf), page.take, (row) => ({
                at: row.updatedAt,
                id: row.reviewId,
              })),
            ),
          ),
      };
    }),
  );

export const DrizzleReviewLocations = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    ReviewLocations,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);
      return {
        follow: (socialAccountId, workspaceId, at) =>
          run(
            db
              .insert(reviewLocations)
              .values({ socialAccountId, workspaceId, nextReadAt: dateOf(at) })
              .onConflictDoNothing({ target: reviewLocations.socialAccountId }),
          ).pipe(Effect.asVoid),
        reschedule: (socialAccountId, nextReadAt) =>
          run(
            db
              .update(reviewLocations)
              .set({ nextReadAt: dateOf(nextReadAt) })
              .where(eq(reviewLocations.socialAccountId, socialAccountId)),
          ).pipe(Effect.asVoid),
        forget: (socialAccountId) =>
          run(
            db.delete(reviewLocations).where(eq(reviewLocations.socialAccountId, socialAccountId)),
          ).pipe(Effect.asVoid),
        due: (before, limit) =>
          run(
            db
              .select()
              .from(reviewLocations)
              .where(lte(reviewLocations.nextReadAt, dateOf(before)))
              .orderBy(reviewLocations.nextReadAt)
              .limit(limit),
          ).pipe(
            Effect.map((rows) =>
              rows.map((row) => ({ ...row, nextReadAt: utcOf(row.nextReadAt) }) as never),
            ),
          ),
      };
    }),
  );

const mentionOf = (row: typeof mentions.$inferSelect) =>
  ({
    mentionId: row.mentionId,
    workspaceId: row.workspaceId,
    socialAccountId: row.socialAccountId,
    platform: row.platform,
    platformMentionId: row.platformMentionId,
    kind: row.kind,
    mediaId: row.mediaId,
    commentId: row.commentId,
    author: row.author ?? null,
    text: row.text,
    permalink: row.permalink,
    mentionedAt: utcOf(row.mentionedAt),
    receivedAt: utcOf(row.receivedAt),
    repliedAt: row.repliedAt === null ? null : utcOf(row.repliedAt),
    lastReplyId: row.lastReplyId,
  }) as MentionFact;

/** The `MentionStore` on `inbox.mentions`. */
export const DrizzleMentionStore = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    MentionStore,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);
      return {
        upsert: (items) =>
          Effect.gen(function* () {
            if (items.length === 0) return { received: [] };
            const ids = items.map((item) => item.mentionId as string);
            const existingRows = yield* run(
              db
                .select({
                  mentionId: mentions.mentionId,
                  receivedAt: mentions.receivedAt,
                  repliedAt: mentions.repliedAt,
                  lastReplyId: mentions.lastReplyId,
                })
                .from(mentions)
                .where(inArray(mentions.mentionId, ids)),
            );
            const existingById = new Map(existingRows.map((row) => [row.mentionId, row]));
            const received: Array<MentionFact> = [];
            const seenNew = new Set<string>();
            for (const item of items) {
              if (!existingById.has(item.mentionId) && !seenNew.has(item.mentionId)) {
                seenNew.add(item.mentionId);
                received.push(item);
              }
            }
            const batch = dedupLast(items, (item) => item.mentionId).map((item) => {
              const existing = existingById.get(item.mentionId);
              return {
                mentionId: item.mentionId,
                workspaceId: item.workspaceId,
                socialAccountId: item.socialAccountId,
                platform: item.platform,
                platformMentionId: item.platformMentionId,
                kind: item.kind,
                mediaId: item.mediaId,
                commentId: item.commentId,
                author: item.author,
                text: item.text,
                permalink: item.permalink,
                mentionedAt: dateOf(item.mentionedAt),
                receivedAt: existing?.receivedAt ?? dateOf(item.receivedAt),
                repliedAt:
                  existing?.repliedAt ?? (item.repliedAt === null ? null : dateOf(item.repliedAt)),
                lastReplyId: existing?.lastReplyId ?? item.lastReplyId,
              };
            });
            for (const part of chunked(batch)) {
              yield* run(
                db
                  .insert(mentions)
                  .values([...part])
                  .onConflictDoUpdate({
                    target: mentions.mentionId,
                    set: {
                      workspaceId: sql`excluded.workspace_id`,
                      socialAccountId: sql`excluded.social_account_id`,
                      platform: sql`excluded.platform`,
                      platformMentionId: sql`excluded.platform_mention_id`,
                      kind: sql`excluded.kind`,
                      mediaId: sql`excluded.media_id`,
                      commentId: sql`excluded.comment_id`,
                      author: sql`excluded.author`,
                      text: sql`excluded.text`,
                      permalink: sql`excluded.permalink`,
                      mentionedAt: sql`excluded.mentioned_at`,
                      receivedAt: sql`excluded.received_at`,
                      repliedAt: sql`excluded.replied_at`,
                      lastReplyId: sql`excluded.last_reply_id`,
                    },
                  }),
              );
            }
            return { received };
          }),
        get: (mentionId) =>
          run(db.select().from(mentions).where(eq(mentions.mentionId, mentionId))).pipe(
            Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), mentionOf)),
          ),
        markReplied: (mentionId, replyId, at) =>
          run(
            db
              .update(mentions)
              .set({ repliedAt: dateOf(at), lastReplyId: replyId })
              .where(eq(mentions.mentionId, mentionId)),
          ).pipe(Effect.asVoid),
        page: (workspaceId, filter, page) =>
          run(
            db
              .select()
              .from(mentions)
              .where(
                and(
                  eq(mentions.workspaceId, workspaceId),
                  ...(filter.socialAccountId === undefined
                    ? []
                    : [eq(mentions.socialAccountId, filter.socialAccountId)]),
                  ...(filter.mentionId === undefined
                    ? []
                    : [eq(mentions.mentionId, filter.mentionId)]),
                  ...(filter.platform === undefined
                    ? []
                    : [eq(mentions.platform, filter.platform)]),
                  ...(filter.kind === undefined ? [] : [eq(mentions.kind, filter.kind)]),
                  ...(filter.replied === undefined
                    ? []
                    : [
                        filter.replied ? isNotNull(mentions.repliedAt) : isNull(mentions.repliedAt),
                      ]),
                  ...afterPage(mentions.mentionedAt, mentions.mentionId, page.after),
                ),
              )
              .orderBy(desc(mentions.mentionedAt), desc(mentions.mentionId))
              .limit(page.take + 1),
          ).pipe(
            Effect.map((rows) =>
              pageOf(rows.map(mentionOf), page.take, (row) => ({
                at: row.mentionedAt,
                id: row.mentionId,
              })),
            ),
          ),
        forgetSocialAccount: (socialAccountId) =>
          run(db.delete(mentions).where(eq(mentions.socialAccountId, socialAccountId))).pipe(
            Effect.asVoid,
          ),
        removeWorkspace: (workspaceId) =>
          run(db.delete(mentions).where(eq(mentions.workspaceId, workspaceId))).pipe(Effect.asVoid),
      };
    }),
  );
