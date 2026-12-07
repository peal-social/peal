import { randomUUID } from "node:crypto";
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
import * as Scope from "effect/Scope";
import {
  type ConversationAnalyticsRecord,
  type InboxActivityEvent,
  InboxAnalyticsStore,
  type MessageTiming,
} from "peal-domain-inbox/Analytics/InboxAnalyticsStore";
import {
  computeMatchStatus,
  type DeliveryStatus,
  type ExecutionStatus,
  executionStatusOf,
  MatchIndex,
  type MatchRow,
  maxMissesPerAutomation,
  type MessageTriggerKind,
  type MissRow,
} from "peal-domain-inbox/Automation/MatchIndex";
import { BroadcastId } from "peal-domain-inbox/Broadcast/Broadcast.id";
import {
  type BroadcastCounts,
  type BroadcastFact,
  type BroadcastRecipientFact,
  BroadcastStore,
} from "peal-domain-inbox/Broadcast/BroadcastStore";
import {
  CommentStore,
  type CommentFact,
  type CommentRow,
} from "peal-domain-inbox/Comment/CommentStore";
import { ContactId } from "peal-domain-inbox/Contact/Contact.id";
import {
  type ContactChannel,
  type ContactFact,
  ContactStore,
  type CustomFieldDefinition,
  type CustomFieldValue,
  normalizeTags,
  participantKeyOf,
} from "peal-domain-inbox/Contact/ContactStore";
import { CustomFieldId } from "peal-domain-inbox/Contact/CustomField.id";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import {
  ConversationStore,
  conversationsKeptFor,
  type ConversationFact,
  type ConversationRow,
  type MessageRow,
} from "peal-domain-inbox/Conversation/ConversationStore";
import { MentionStore, type MentionFact } from "peal-domain-inbox/Mention/MentionStore";
import { cursorOf, type PageEnd } from "peal-domain-inbox/Page";
import type { Platform } from "peal-domain-inbox/Platform";
import { reviewsKeptFor, ReviewStore, type ReviewFact } from "peal-domain-inbox/Review/ReviewStore";
import { MailboxIndex, type MailboxRow } from "peal-domain-inbox/SocialAccount/MailboxIndex";
import { type DueRow, ThreadIndex, type ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { dateAt } from "../Dates.ts";
import { sharedDrizzle } from "../SharedDrizzle.ts";
import { ReviewLocations } from "./ReviewLocations.ts";
import {
  automationMisses,
  automationTriggerHints,
  broadcastRecipients,
  broadcasts,
  commentMarks,
  comments,
  contactChannels,
  contactFieldValues,
  contacts,
  conversations,
  customFieldDefinitions,
  mailboxes,
  matches,
  mentions,
  messages,
  reviewDoubts,
  reviewLocations,
  reviews,
  threads,
} from "./schema.ts";

const dateOf = (at: DateTime.Utc) => new Date(DateTime.toEpochMillis(at));
const utcOf = (date: Date) => DateTime.makeUnsafe(date);
const utcOrNull = (date: Date | null) => (date === null ? null : utcOf(date));
const dateOrNull = (at: DateTime.Utc | null) => (at === null ? null : dateOf(at));

/** The rows after a page's end, newest first: `(time, id) < (end)`. */
const afterPage = (time: unknown, id: unknown, after: Option.Option<PageEnd>) =>
  Option.match(after, {
    onNone: () => [],
    onSome: (end) => [
      sql`(${time}, ${id}) < (${new Date(end.at).toISOString()}::timestamptz, ${end.id})`,
    ],
  });

/** A page from `take + 1` rows: the first `take`, and a cursor when there is more. */
const pageOf = <R>(
  rows: ReadonlyArray<R>,
  take: number,
  endOf: (row: R) => { at: DateTime.Utc; id: string },
) => {
  const entries = rows.slice(0, take);
  const last = entries.at(-1);
  return {
    entries,
    cursor: rows.length > take && last !== undefined ? cursorOf(endOf(last)) : null,
  };
};

/** Splits a batch into fixed-size chunks to keep multi-row SQL statements bounded. */
const chunked = <A>(items: ReadonlyArray<A>, size = 200): ReadonlyArray<ReadonlyArray<A>> => {
  const out: Array<ReadonlyArray<A>> = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/** Deduplicates a batch by key (last write wins) so Postgres multi-row `ON CONFLICT DO UPDATE` never hits the same key twice. */
const dedupLast = <A>(items: ReadonlyArray<A>, keyOf: (item: A) => string): ReadonlyArray<A> => {
  const map = new Map<string, A>();
  for (const item of items) map.set(keyOf(item), item);
  return [...map.values()];
};

/** One pool for the inbox's stores, in this Layer's scope; a failed query is a defect, as the ports have no error. */
const pool = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Effect.gen(function* () {
    const { db, scope } = yield* sharedDrizzle(url);
    const run = <A, QE, QR>(query: Effect.Effect<A, QE, QR>) =>
      query.pipe(Scope.provide(scope), Effect.orDie);
    return { db, run };
  });

/** The `ThreadIndex` on `inbox.threads`, counting comments in `inbox.comments`. */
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

const conversationOf = (row: typeof conversations.$inferSelect) =>
  ({
    conversationId: row.conversationId,
    workspaceId: row.workspaceId,
    socialAccountId: row.socialAccountId,
    platform: row.platform,
    platformConversationId: row.platformConversationId,
    participants: row.participants,
    status: row.status === "archived" ? "archived" : "active",
    request: row.request,
    revision: row.revision,
    lastMessageAt: utcOf(row.lastMessageAt),
    lastFromOthersAt: utcOrNull(row.lastFromOthersAt),
    unlistedAt: utcOrNull(row.unlistedAt),
  }) as ConversationFact;

/** The `ConversationStore` on `inbox.conversations` and `inbox.messages`. */
export const DrizzleConversationStore = <E, R>(
  url: Effect.Effect<Redacted.Redacted<string>, E, R>,
) =>
  Layer.effect(
    ConversationStore,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);
      const drop = (conversationIds: ReadonlyArray<string>) =>
        conversationIds.length === 0
          ? Effect.void
          : Effect.gen(function* () {
              yield* run(
                db.delete(messages).where(inArray(messages.conversationId, [...conversationIds])),
              );
              yield* run(
                db
                  .delete(conversations)
                  .where(inArray(conversations.conversationId, [...conversationIds])),
              );
            });
      const latest = (conversationId: string, fromOthers: boolean) =>
        run(
          db
            .select({ at: sql<string | null>`max(${messages.sentAt})` })
            .from(messages)
            .where(
              and(
                eq(messages.conversationId, conversationId),
                ...(fromOthers ? [eq(messages.fromSocialAccount, false)] : []),
              ),
            ),
        ).pipe(
          Effect.map((rows) =>
            rows[0]?.at == null ? null : DateTime.makeUnsafe(new Date(rows[0].at)),
          ),
        );
      return {
        write: (read) =>
          Effect.gen(function* () {
            const keptSince =
              DateTime.toEpochMillis(read.at) - Duration.toMillis(conversationsKeptFor);
            const received: Array<ConversationId> = [];
            const listed: Array<string> = [];
            for (const { conversation, complete, messages: read_, deleted } of read.conversations) {
              const id = conversation.conversationId;
              listed.push(id);
              const before = yield* run(
                db.select().from(conversations).where(eq(conversations.conversationId, id)),
              );
              const held = new Set(
                (yield* run(
                  db
                    .select({ id: messages.platformMessageId })
                    .from(messages)
                    .where(eq(messages.conversationId, id)),
                )).map((row) => row.id),
              );
              const kept = read_.filter(
                (message) => DateTime.toEpochMillis(message.sentAt) >= keptSince,
              );
              let fresh = false;
              for (const message of kept) {
                if (
                  !held.has(message.platformMessageId) &&
                  !message.fromSocialAccount &&
                  DateTime.toEpochMillis(message.sentAt) >= DateTime.toEpochMillis(read.since)
                ) {
                  fresh = true;
                }
                const values = {
                  conversationId: id,
                  platformMessageId: message.platformMessageId,
                  fromSocialAccount: message.fromSocialAccount,
                  senderId: message.senderId,
                  text: message.text,
                  sentAt: dateOf(message.sentAt),
                  files: message.files,
                  attachments: message.attachments ?? null,
                };
                yield* run(
                  db
                    .insert(messages)
                    .values(values)
                    .onConflictDoUpdate({
                      target: [messages.conversationId, messages.platformMessageId],
                      set: values,
                    }),
                );
              }
              if (fresh) received.push(id);
              if (deleted.length > 0) {
                yield* run(
                  db
                    .delete(messages)
                    .where(
                      and(
                        eq(messages.conversationId, id),
                        inArray(messages.platformMessageId, [...deleted]),
                      ),
                    ),
                );
              }
              if (complete) {
                const seen = kept.map((message) => message.platformMessageId);
                yield* run(
                  db
                    .delete(messages)
                    .where(
                      and(
                        eq(messages.conversationId, id),
                        ...(seen.length === 0
                          ? []
                          : [notInArray(messages.platformMessageId, seen)]),
                      ),
                    ),
                );
              }
              const last = yield* latest(id, false);
              if (last === null && before.length === 0) continue;
              const fromOthers = yield* latest(id, true);
              const values = {
                ...conversation,
                status: before[0]?.status ?? "active",
                lastMessageAt:
                  last !== null ? dateOf(last) : (before[0]?.lastMessageAt ?? dateOf(read.at)),
                lastFromOthersAt:
                  fromOthers !== null ? dateOf(fromOthers) : (before[0]?.lastFromOthersAt ?? null),
                unlistedAt: null,
              };
              yield* run(
                db
                  .insert(conversations)
                  .values(values)
                  .onConflictDoUpdate({ target: conversations.conversationId, set: values }),
              );
            }
            if (read.listedWhole && read.conversations.length > 0) {
              const missed = yield* run(
                db
                  .select({
                    id: conversations.conversationId,
                    unlistedAt: conversations.unlistedAt,
                  })
                  .from(conversations)
                  .where(
                    and(
                      eq(conversations.socialAccountId, read.socialAccountId),
                      notInArray(conversations.conversationId, listed),
                    ),
                  ),
              );
              const twice = missed.filter((row) => row.unlistedAt !== null).map((row) => row.id);
              const once = missed.filter((row) => row.unlistedAt === null).map((row) => row.id);
              yield* drop(twice);
              if (once.length > 0) {
                yield* run(
                  db
                    .update(conversations)
                    .set({ unlistedAt: dateOf(read.at) })
                    .where(inArray(conversations.conversationId, once)),
                );
              }
            }
            const [last] = yield* run(
              db
                .select({ at: sql<string | null>`max(${conversations.lastMessageAt})` })
                .from(conversations)
                .where(eq(conversations.socialAccountId, read.socialAccountId)),
            );
            return {
              received,
              lastMessageAt: last?.at == null ? null : DateTime.makeUnsafe(dateAt(last.at)),
            };
          }),
        revisions: (socialAccountId) =>
          run(
            db
              .select({
                id: conversations.platformConversationId,
                revision: conversations.revision,
              })
              .from(conversations)
              .where(eq(conversations.socialAccountId, socialAccountId)),
          ).pipe(Effect.map((rows) => new Map(rows.map((row) => [row.id, row.revision])))),
        facts: (conversationId) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(conversations)
                .where(eq(conversations.conversationId, conversationId)),
            );
            const row = rows[0];
            if (row === undefined) return Option.none();
            const fact = conversationOf(row);
            if (fact.platform !== "tiktok" || fact.lastFromOthersAt === null) {
              return Option.some(fact);
            }
            const [counted] = yield* run(
              db
                .select({ total: sql<number>`count(*)::int` })
                .from(messages)
                .where(
                  and(
                    eq(messages.conversationId, conversationId),
                    eq(messages.fromSocialAccount, true),
                    gte(messages.sentAt, dateOf(fact.lastFromOthersAt)),
                  ),
                ),
            );
            return Option.some({
              ...fact,
              outboundSinceLastInbound: Number(counted?.total ?? 0),
            });
          }),
        takeBack: (socialAccountId, platformMessageIds) =>
          platformMessageIds.length === 0
            ? Effect.void
            : run(
                db
                  .delete(messages)
                  .where(
                    and(
                      inArray(messages.platformMessageId, [...platformMessageIds]),
                      inArray(
                        messages.conversationId,
                        db
                          .select({ id: conversations.conversationId })
                          .from(conversations)
                          .where(eq(conversations.socialAccountId, socialAccountId)),
                      ),
                    ),
                  ),
              ).pipe(Effect.asVoid),
        purge: (now) =>
          Effect.gen(function* () {
            const keptSince = dateAt(
              DateTime.toEpochMillis(now) - Duration.toMillis(conversationsKeptFor),
            );
            yield* run(db.delete(messages).where(lt(messages.sentAt, keptSince)));
            const old = yield* run(
              db
                .select({ id: conversations.conversationId })
                .from(conversations)
                .where(lt(conversations.lastMessageAt, keptSince)),
            );
            yield* drop(old.map((row) => row.id));
          }),
        forgetSocialAccount: (socialAccountId) =>
          run(
            db
              .select({ id: conversations.conversationId })
              .from(conversations)
              .where(eq(conversations.socialAccountId, socialAccountId)),
          ).pipe(Effect.flatMap((rows) => drop(rows.map((row) => row.id)))),
        removeWorkspace: (workspaceId) =>
          run(
            db
              .select({ id: conversations.conversationId })
              .from(conversations)
              .where(eq(conversations.workspaceId, workspaceId)),
          ).pipe(Effect.flatMap((rows) => drop(rows.map((row) => row.id)))),
        markRead: (conversationId, at) =>
          run(
            db
              .update(conversations)
              .set({ readAt: dateOf(at) })
              .where(
                and(
                  eq(conversations.conversationId, conversationId),
                  sql`(${conversations.readAt} is null or ${conversations.readAt} < ${dateOf(at).toISOString()}::timestamptz)`,
                ),
              ),
          ).pipe(Effect.asVoid),
        upsertOutbound: (input) =>
          Effect.gen(function* () {
            const before = yield* run(
              db
                .select()
                .from(conversations)
                .where(eq(conversations.conversationId, input.conversationId)),
            );
            const existing = before[0];
            const values = {
              conversationId: input.conversationId,
              workspaceId: input.workspaceId,
              socialAccountId: input.socialAccountId,
              platform: input.platform,
              platformConversationId: input.platformConversationId,
              participants:
                existing !== undefined && existing.participants.length > 0
                  ? existing.participants
                  : [...input.participants],
              status: "active",
              request: false,
              revision: existing?.revision ?? null,
              lastMessageAt:
                existing !== undefined &&
                existing.lastMessageAt.getTime() > DateTime.toEpochMillis(input.at)
                  ? existing.lastMessageAt
                  : dateOf(input.at),
              lastFromOthersAt: existing?.lastFromOthersAt ?? null,
              unlistedAt: null,
            };
            yield* run(
              db
                .insert(conversations)
                .values(values)
                .onConflictDoUpdate({ target: conversations.conversationId, set: values }),
            );
          }),
        setStatus: (conversationId, status) =>
          run(
            db
              .update(conversations)
              .set({ status })
              .where(eq(conversations.conversationId, conversationId)),
          ).pipe(Effect.asVoid),
        acceptRequest: (conversationId) =>
          run(
            db
              .update(conversations)
              .set({ request: false })
              .where(eq(conversations.conversationId, conversationId)),
          ).pipe(Effect.asVoid),
        deleteConversation: (conversationId) => drop([conversationId]),
        updateMessageText: (conversationId, platformMessageId, text) =>
          run(
            db
              .update(messages)
              .set({ text })
              .where(
                and(
                  eq(messages.conversationId, conversationId),
                  eq(messages.platformMessageId, platformMessageId),
                ),
              ),
          ).pipe(Effect.asVoid),
        page: (workspaceId, filter, page) =>
          Effect.gen(function* () {
            const unreadCondition = sql`(${conversations.lastFromOthersAt} is not null and (${conversations.readAt} is null or ${conversations.readAt} < ${conversations.lastFromOthersAt}))`;
            const readCondition = sql`(${conversations.lastFromOthersAt} is null or (${conversations.readAt} is not null and ${conversations.readAt} >= ${conversations.lastFromOthersAt}))`;
            const needle = filter.q?.trim();
            const searchPattern =
              needle === undefined || needle === ""
                ? null
                : `%${needle.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
            const searchCondition =
              searchPattern === null
                ? null
                : sql`(${conversations.participants}::text ilike ${searchPattern} escape '\\' or exists (select 1 from ${messages} where ${messages.conversationId} = ${conversations.conversationId} and ${messages.text} ilike ${searchPattern} escape '\\'))`;
            if (filter.participantKeys !== undefined && filter.participantKeys.length === 0) {
              return { entries: [], cursor: null };
            }
            const participantCondition =
              filter.participantKeys === undefined
                ? null
                : sql`exists (select 1 from jsonb_array_elements(${conversations.participants}) as p where (${conversations.platform} || ':' || (p->>'platformId')) in (${sql.join(
                    filter.participantKeys.map((key) => sql`${key}`),
                    sql`, `,
                  )}))`;
            const rows = yield* run(
              db
                .select()
                .from(conversations)
                .where(
                  and(
                    eq(conversations.workspaceId, workspaceId),
                    ...(filter.socialAccountId === undefined
                      ? []
                      : [eq(conversations.socialAccountId, filter.socialAccountId)]),
                    ...(filter.conversationId === undefined
                      ? []
                      : [eq(conversations.conversationId, filter.conversationId)]),
                    ...(filter.platform === undefined
                      ? []
                      : [eq(conversations.platform, filter.platform)]),
                    ...(filter.status === undefined
                      ? []
                      : [eq(conversations.status, filter.status)]),
                    ...(filter.updatedSince === undefined
                      ? []
                      : [gte(conversations.lastMessageAt, dateOf(filter.updatedSince))]),
                    ...(filter.folder === undefined
                      ? []
                      : [eq(conversations.request, filter.folder === "requests")]),
                    ...(filter.unread === undefined
                      ? []
                      : [filter.unread ? unreadCondition : readCondition]),
                    ...(searchCondition === null ? [] : [searchCondition]),
                    ...(participantCondition === null ? [] : [participantCondition]),
                    ...afterPage(
                      conversations.lastMessageAt,
                      conversations.conversationId,
                      page.after,
                    ),
                  ),
                )
                .orderBy(desc(conversations.lastMessageAt), desc(conversations.conversationId))
                .limit(page.take + 1),
            );
            const listed = rows.map((row): ConversationRow => {
              const fact = conversationOf(row);
              const readAt = utcOrNull(row.readAt);
              return {
                conversationId: fact.conversationId,
                socialAccountId: fact.socialAccountId,
                platform: fact.platform,
                participants: fact.participants,
                status: fact.status ?? "active",
                request: fact.request,
                lastMessageAt: fact.lastMessageAt,
                lastFromOthersAt: fact.lastFromOthersAt,
                readAt,
                unread:
                  fact.lastFromOthersAt !== null &&
                  (readAt === null ||
                    DateTime.toEpochMillis(readAt) < DateTime.toEpochMillis(fact.lastFromOthersAt)),
              };
            });
            return pageOf(listed, page.take, (row) => ({
              at: row.lastMessageAt,
              id: row.conversationId,
            }));
          }),
        unreadCount: (workspaceId, filter = {}) =>
          Effect.gen(function* () {
            const unreadCondition = sql`(${conversations.lastFromOthersAt} is not null and (${conversations.readAt} is null or ${conversations.readAt} < ${conversations.lastFromOthersAt}))`;
            const rows = yield* run(
              db
                .select({
                  socialAccountId: conversations.socialAccountId,
                  platform: conversations.platform,
                  count: sql<number>`count(*)::int`,
                })
                .from(conversations)
                .where(
                  and(
                    eq(conversations.workspaceId, workspaceId),
                    eq(conversations.status, "active"),
                    unreadCondition,
                    ...(filter.socialAccountId === undefined
                      ? []
                      : [eq(conversations.socialAccountId, filter.socialAccountId)]),
                    ...(filter.platform === undefined
                      ? []
                      : [eq(conversations.platform, filter.platform)]),
                  ),
                )
                .groupBy(conversations.socialAccountId, conversations.platform)
                .orderBy(conversations.socialAccountId),
            );
            const bySocialAccount = rows.map((row) => ({
              socialAccountId: row.socialAccountId as SocialAccountId,
              platform: row.platform as Platform,
              count: Number(row.count),
            }));
            return {
              total: bySocialAccount.reduce((sum, row) => sum + row.count, 0),
              bySocialAccount,
            };
          }),
        messages: (conversationId, page) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(messages)
                .where(
                  and(
                    eq(messages.conversationId, conversationId),
                    ...afterPage(messages.sentAt, messages.platformMessageId, page.after),
                  ),
                )
                .orderBy(desc(messages.sentAt), desc(messages.platformMessageId))
                .limit(page.take + 1),
            );
            const listed = rows.map((row): MessageRow => ({
              platformMessageId: row.platformMessageId,
              fromSocialAccount: row.fromSocialAccount,
              senderId: row.senderId,
              text: row.text,
              sentAt: utcOf(row.sentAt),
              files: row.files,
              ...(row.attachments === null ? {} : { attachments: row.attachments }),
            }));
            return pageOf(listed, page.take, (row) => ({
              at: row.sentAt,
              id: row.platformMessageId,
            }));
          }),
        message: (conversationId, platformMessageId) =>
          run(
            db
              .select()
              .from(messages)
              .where(
                and(
                  eq(messages.conversationId, conversationId),
                  eq(messages.platformMessageId, platformMessageId),
                ),
              ),
          ).pipe(
            Effect.map((rows) => {
              const row = rows[0];
              if (row === undefined) return Option.none();
              return Option.some({
                conversationId: row.conversationId as ConversationId,
                platformMessageId: row.platformMessageId,
                fromSocialAccount: row.fromSocialAccount,
                senderId: row.senderId,
                text: row.text,
                sentAt: utcOf(row.sentAt),
                files: row.files,
                ...(row.attachments === null ? {} : { attachments: row.attachments }),
              });
            }),
          ),
      };
    }),
  );

/** The `MailboxIndex` on `inbox.mailboxes`. */
export const DrizzleMailboxIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    MailboxIndex,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);
      return {
        put: (row) => {
          const values = { ...row, since: dateOf(row.since), nextReadAt: dateOf(row.nextReadAt) };
          return run(
            db
              .insert(mailboxes)
              .values(values)
              .onConflictDoUpdate({ target: mailboxes.socialAccountId, set: values }),
          ).pipe(Effect.asVoid);
        },
        reschedule: (socialAccountId, nextReadAt) =>
          run(
            db
              .update(mailboxes)
              .set({ nextReadAt: dateOf(nextReadAt) })
              .where(eq(mailboxes.socialAccountId, socialAccountId)),
          ).pipe(Effect.asVoid),
        remove: (socialAccountId) =>
          run(db.delete(mailboxes).where(eq(mailboxes.socialAccountId, socialAccountId))).pipe(
            Effect.asVoid,
          ),
        due: (before, limit) =>
          run(
            db
              .select()
              .from(mailboxes)
              .where(lte(mailboxes.nextReadAt, dateOf(before)))
              .orderBy(mailboxes.nextReadAt)
              .limit(limit),
          ).pipe(
            Effect.map((rows) =>
              rows.map(
                (row) =>
                  ({
                    ...row,
                    since: utcOf(row.since),
                    nextReadAt: utcOf(row.nextReadAt),
                  }) as MailboxRow,
              ),
            ),
          ),
      };
    }),
  );

/** The `MatchIndex` on `inbox.matches` and `inbox.automation_misses`. */
export const DrizzleMatchIndex = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    MatchIndex,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);

      const toMatchRow = (row: typeof matches.$inferSelect): MatchRow =>
        ({
          automationId: row.automationId,
          commentId: row.commentId,
          outcome: row.outcome,
          status: row.status as ExecutionStatus,
          dmReplyId: row.dmReplyId,
          publicReplyId: row.publicReplyId,
          dmStatus: row.dmStatus as DeliveryStatus | null,
          publicReplyStatus: row.publicReplyStatus as DeliveryStatus | null,
          failureCode: row.failureCode,
          at: utcOf(row.at),
          ...(row.updatedAt === null ? {} : { updatedAt: utcOf(row.updatedAt) }),
        }) as MatchRow;

      return {
        record: (row) =>
          Effect.gen(function* () {
            const [existing] = yield* run(
              db
                .select()
                .from(matches)
                .where(
                  and(
                    eq(matches.automationId, row.automationId),
                    eq(matches.commentId, row.commentId),
                  ),
                )
                .limit(1),
            );
            let status: ExecutionStatus = executionStatusOf(row);
            let dmReplyId = row.dmReplyId ?? null;
            let publicReplyId = row.publicReplyId ?? null;
            let dmStatus: DeliveryStatus | null = row.dmStatus ?? null;
            let publicReplyStatus: DeliveryStatus | null = row.publicReplyStatus ?? null;
            let failureCode: string | null = row.failureCode ?? null;
            let updatedAt = dateOf(row.updatedAt ?? row.at);

            if (
              existing !== undefined &&
              row.outcome._tag === "Replied" &&
              existing.outcome._tag === "Replied"
            ) {
              dmReplyId = row.dmReplyId ?? (existing.dmReplyId as typeof dmReplyId);
              publicReplyId = row.publicReplyId ?? (existing.publicReplyId as typeof publicReplyId);
              const existingDmStatus = existing.dmStatus as DeliveryStatus | null;
              const existingPubStatus = existing.publicReplyStatus as DeliveryStatus | null;
              dmStatus =
                existingDmStatus !== null && existingDmStatus !== "pending"
                  ? existingDmStatus
                  : dmStatus;
              publicReplyStatus =
                existingPubStatus !== null && existingPubStatus !== "pending"
                  ? existingPubStatus
                  : publicReplyStatus;
              const computed = computeMatchStatus({
                outcome: row.outcome,
                dmReplyId,
                publicReplyId,
                dmStatus,
                publicReplyStatus,
                dmFailureCode: dmStatus === "failed" ? existing.failureCode : null,
                publicFailureCode: publicReplyStatus === "failed" ? existing.failureCode : null,
              });
              status = computed.status;
              failureCode = computed.failureCode;
              if (existing.updatedAt !== null) updatedAt = existing.updatedAt;
            }

            const values = {
              automationId: row.automationId,
              commentId: row.commentId,
              outcome: row.outcome,
              status,
              dmReplyId,
              publicReplyId,
              dmStatus,
              publicReplyStatus,
              failureCode,
              at: dateOf(row.at),
              updatedAt,
            };
            yield* run(
              db
                .insert(matches)
                .values(values)
                .onConflictDoUpdate({
                  target: [matches.automationId, matches.commentId],
                  set: values,
                }),
            );
          }),
        attachPublicReply: ({ automationId, commentId, publicReplyId, at }) =>
          Effect.gen(function* () {
            const [existing] = yield* run(
              db
                .select()
                .from(matches)
                .where(
                  and(eq(matches.automationId, automationId), eq(matches.commentId, commentId)),
                )
                .limit(1),
            );
            if (existing === undefined || existing.outcome._tag !== "Replied") return;
            const dmStatus = existing.dmStatus as DeliveryStatus | null;
            const publicReplyStatus =
              (existing.publicReplyStatus as DeliveryStatus | null) ?? "pending";
            const computed = computeMatchStatus({
              outcome: existing.outcome as MatchRow["outcome"],
              dmReplyId: existing.dmReplyId as MatchRow["dmReplyId"] & (string | null),
              publicReplyId,
              dmStatus,
              publicReplyStatus,
              dmFailureCode: dmStatus === "failed" ? existing.failureCode : null,
              publicFailureCode: publicReplyStatus === "failed" ? existing.failureCode : null,
            });
            yield* run(
              db
                .update(matches)
                .set({
                  publicReplyId,
                  publicReplyStatus,
                  status: computed.status,
                  failureCode: computed.failureCode,
                  updatedAt: dateOf(at),
                })
                .where(
                  and(eq(matches.automationId, automationId), eq(matches.commentId, commentId)),
                ),
            );
          }),
        settleReply: ({ replyId, kind, deliveryStatus, failureCode, at }) =>
          Effect.gen(function* () {
            const matched = yield* run(
              db
                .select()
                .from(matches)
                .where(
                  kind === "dm"
                    ? eq(matches.dmReplyId, replyId)
                    : eq(matches.publicReplyId, replyId),
                ),
            );
            for (const existing of matched) {
              if (existing.outcome._tag !== "Replied") continue;
              const dmReplyId = existing.dmReplyId as MatchRow["dmReplyId"] & (string | null);
              const publicReplyId = existing.publicReplyId as MatchRow["publicReplyId"] &
                (string | null);
              const dmStatus =
                kind === "dm" ? deliveryStatus : (existing.dmStatus as DeliveryStatus | null);
              const publicReplyStatus =
                kind === "reply"
                  ? deliveryStatus
                  : (existing.publicReplyStatus as DeliveryStatus | null);
              const computed = computeMatchStatus({
                outcome: existing.outcome as MatchRow["outcome"],
                dmReplyId,
                publicReplyId,
                dmStatus,
                publicReplyStatus,
                dmFailureCode:
                  kind === "dm" ? failureCode : dmStatus === "failed" ? existing.failureCode : null,
                publicFailureCode:
                  kind === "reply"
                    ? failureCode
                    : publicReplyStatus === "failed"
                      ? existing.failureCode
                      : null,
              });
              yield* run(
                db
                  .update(matches)
                  .set({
                    dmStatus,
                    publicReplyStatus,
                    status: computed.status,
                    failureCode: computed.failureCode,
                    updatedAt: dateOf(at),
                  })
                  .where(
                    and(
                      eq(matches.automationId, existing.automationId),
                      eq(matches.commentId, existing.commentId),
                    ),
                  ),
              );
            }
          }),
        latest: (automationId, limit, status) =>
          run(
            db
              .select()
              .from(matches)
              .where(
                status === undefined
                  ? eq(matches.automationId, automationId)
                  : and(eq(matches.automationId, automationId), eq(matches.status, status)),
              )
              .orderBy(desc(matches.at), desc(matches.commentId))
              .limit(limit),
          ).pipe(Effect.map((rows) => rows.map(toMatchRow))),
        recordMiss: (row) =>
          Effect.gen(function* () {
            const values = {
              automationId: row.automationId,
              commentId: row.commentId,
              textSnippet: row.textSnippet,
              writtenAt: dateOf(row.writtenAt),
              at: dateOf(row.at),
            };
            yield* run(
              db
                .insert(automationMisses)
                .values(values)
                .onConflictDoUpdate({
                  target: [automationMisses.automationId, automationMisses.commentId],
                  set: values,
                }),
            );
            const overflow = yield* run(
              db
                .select({ commentId: automationMisses.commentId })
                .from(automationMisses)
                .where(eq(automationMisses.automationId, row.automationId))
                .orderBy(desc(automationMisses.at), desc(automationMisses.commentId))
                .offset(maxMissesPerAutomation),
            );
            if (overflow.length > 0) {
              yield* run(
                db.delete(automationMisses).where(
                  and(
                    eq(automationMisses.automationId, row.automationId),
                    inArray(
                      automationMisses.commentId,
                      overflow.map((item) => item.commentId),
                    ),
                  ),
                ),
              );
            }
          }),
        misses: (automationId, limit) =>
          run(
            db
              .select()
              .from(automationMisses)
              .where(eq(automationMisses.automationId, automationId))
              .orderBy(desc(automationMisses.at), desc(automationMisses.commentId))
              .limit(limit),
          ).pipe(
            Effect.map((rows) =>
              rows.map(
                (row) =>
                  ({
                    automationId: row.automationId,
                    commentId: row.commentId,
                    textSnippet: row.textSnippet,
                    writtenAt: utcOf(row.writtenAt),
                    at: utcOf(row.at),
                  }) as MissRow,
              ),
            ),
          ),
        recordMessageTrigger: ({ socialAccountId, platformMessageId, kind, at }) =>
          run(
            db
              .insert(automationTriggerHints)
              .values({
                socialAccountId,
                platformMessageId,
                kind,
                at: dateOf(at),
              })
              .onConflictDoUpdate({
                target: [
                  automationTriggerHints.socialAccountId,
                  automationTriggerHints.platformMessageId,
                ],
                set: { kind, at: dateOf(at) },
              }),
          ).pipe(Effect.asVoid),
        messageTrigger: (socialAccountId, platformMessageId) =>
          run(
            db
              .select({ kind: automationTriggerHints.kind })
              .from(automationTriggerHints)
              .where(
                and(
                  eq(automationTriggerHints.socialAccountId, socialAccountId),
                  eq(automationTriggerHints.platformMessageId, platformMessageId),
                ),
              )
              .limit(1),
          ).pipe(
            Effect.map((rows): MessageTriggerKind | null => {
              const kind = rows[0]?.kind;
              return kind === "story_reply" || kind === "story_mention" ? kind : null;
            }),
          ),
        remove: (automationId) =>
          Effect.all(
            [
              run(db.delete(matches).where(eq(matches.automationId, automationId))),
              run(
                db.delete(automationMisses).where(eq(automationMisses.automationId, automationId)),
              ),
            ],
            { discard: true },
          ),
      };
    }),
  );

/** The reviews sweep's `ReviewLocations` on `inbox.review_locations`. */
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

const customFieldOf = (row: typeof customFieldDefinitions.$inferSelect) =>
  ({
    fieldId: CustomFieldId.make(row.fieldId),
    workspaceId: row.workspaceId,
    name: row.name,
    slug: row.slug,
    type: row.type,
    description: row.description,
    options: row.options,
    createdAt: utcOf(row.createdAt),
    updatedAt: utcOf(row.updatedAt),
  }) as CustomFieldDefinition;

/** The `ContactStore` on `inbox.contacts`, `inbox.contact_channels`, `inbox.custom_field_definitions`, and `inbox.contact_field_values`. */
export const DrizzleContactStore = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    ContactStore,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);

      const hydrate = Effect.fn(function* (
        contactRows: ReadonlyArray<typeof contacts.$inferSelect>,
      ) {
        if (contactRows.length === 0) return [] as ReadonlyArray<ContactFact>;
        const ids = contactRows.map((row) => row.contactId);
        const [channelRows, fieldRows] = yield* Effect.all([
          run(db.select().from(contactChannels).where(inArray(contactChannels.contactId, ids))),
          run(
            db.select().from(contactFieldValues).where(inArray(contactFieldValues.contactId, ids)),
          ),
        ]);
        const channelsByContact = new Map<string, Array<ContactChannel>>();
        for (const ch of channelRows) {
          const list = channelsByContact.get(ch.contactId) ?? [];
          list.push({
            platform: ch.platform as ContactChannel["platform"],
            platformUserId: ch.platformUserId,
            socialAccountId: ch.socialAccountId as ContactChannel["socialAccountId"],
            handle: ch.handle,
            displayName: ch.displayName,
            linkedAt: utcOf(ch.linkedAt),
          });
          channelsByContact.set(ch.contactId, list);
        }
        const fieldsByContact = new Map<string, Record<string, CustomFieldValue>>();
        for (const fv of fieldRows) {
          const rec = fieldsByContact.get(fv.contactId) ?? {};
          rec[fv.slug] = fv.value;
          fieldsByContact.set(fv.contactId, rec);
        }
        return contactRows.map((row): ContactFact => ({
          contactId: ContactId.make(row.contactId),
          workspaceId: WorkspaceId.make(row.workspaceId),
          displayName: row.displayName,
          email: row.email,
          phone: row.phone,
          notes: row.notes,
          tags: row.tags,
          isSubscribed: row.isSubscribed,
          channels: channelsByContact.get(row.contactId) ?? [],
          fields: fieldsByContact.get(row.contactId) ?? {},
          lastInteractionAt: utcOrNull(row.lastInteractionAt),
          createdAt: utcOf(row.createdAt),
          updatedAt: utcOf(row.updatedAt),
        }));
      });

      const loadOne = (workspaceId: string, contactId: ContactId) =>
        run(
          db
            .select()
            .from(contacts)
            .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.contactId, contactId))),
        ).pipe(
          Effect.flatMap(hydrate),
          Effect.map((list) => Option.fromUndefinedOr(list[0])),
        );

      return {
        create: (contact) =>
          Effect.gen(function* () {
            const tags = normalizeTags(contact.tags);
            yield* run(
              db.insert(contacts).values({
                contactId: contact.contactId,
                workspaceId: contact.workspaceId,
                displayName: contact.displayName,
                email: contact.email,
                phone: contact.phone,
                notes: contact.notes,
                tags,
                isSubscribed: contact.isSubscribed,
                lastInteractionAt:
                  contact.lastInteractionAt === null ? null : dateOf(contact.lastInteractionAt),
                createdAt: dateOf(contact.createdAt),
                updatedAt: dateOf(contact.updatedAt),
              }),
            );
            const channelBatch = dedupLast(
              contact.channels,
              (ch) => `${ch.platform}\u0000${ch.platformUserId}`,
            ).map((ch) => ({
              workspaceId: contact.workspaceId,
              platform: ch.platform,
              platformUserId: ch.platformUserId,
              contactId: contact.contactId,
              socialAccountId: ch.socialAccountId,
              handle: ch.handle,
              displayName: ch.displayName,
              linkedAt: dateOf(ch.linkedAt),
            }));
            if (channelBatch.length > 0) {
              yield* run(
                db
                  .insert(contactChannels)
                  .values([...channelBatch])
                  .onConflictDoUpdate({
                    target: [
                      contactChannels.workspaceId,
                      contactChannels.platform,
                      contactChannels.platformUserId,
                    ],
                    set: {
                      contactId: sql`excluded.contact_id`,
                      socialAccountId: sql`excluded.social_account_id`,
                      handle: sql`excluded.handle`,
                      displayName: sql`excluded.display_name`,
                      linkedAt: sql`excluded.linked_at`,
                    },
                  }),
              );
            }
            const fieldBatch = Object.entries(contact.fields).map(([slug, value]) => ({
              contactId: contact.contactId,
              slug,
              workspaceId: contact.workspaceId,
              value,
              updatedAt: dateOf(contact.updatedAt),
            }));
            if (fieldBatch.length > 0) {
              yield* run(
                db
                  .insert(contactFieldValues)
                  .values(fieldBatch)
                  .onConflictDoUpdate({
                    target: [contactFieldValues.contactId, contactFieldValues.slug],
                    set: { value: sql`excluded.value`, updatedAt: sql`excluded.updated_at` },
                  }),
              );
            }
            return { ...contact, tags };
          }),
        get: (workspaceId, contactId) => loadOne(workspaceId, contactId),
        getMany: (workspaceId, contactIds) =>
          Effect.gen(function* () {
            const uniqueIds = [...new Set(contactIds)];
            if (uniqueIds.length === 0) return [] as ReadonlyArray<ContactFact>;
            const contactRows = yield* run(
              db
                .select()
                .from(contacts)
                .where(
                  and(
                    eq(contacts.workspaceId, workspaceId),
                    inArray(contacts.contactId, uniqueIds),
                  ),
                ),
            );
            return yield* hydrate(contactRows);
          }),
        update: (workspaceId, contactId, patch, at) =>
          Effect.gen(function* () {
            const existing = yield* loadOne(workspaceId, contactId);
            if (Option.isNone(existing)) return Option.none();
            yield* run(
              db
                .update(contacts)
                .set({
                  ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
                  ...(patch.email !== undefined ? { email: patch.email } : {}),
                  ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
                  ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
                  ...(patch.tags !== undefined ? { tags: normalizeTags(patch.tags) } : {}),
                  ...(patch.isSubscribed !== undefined ? { isSubscribed: patch.isSubscribed } : {}),
                  updatedAt: dateOf(at),
                })
                .where(
                  and(eq(contacts.workspaceId, workspaceId), eq(contacts.contactId, contactId)),
                ),
            );
            return yield* loadOne(workspaceId, contactId);
          }),
        delete: (workspaceId, contactId) =>
          Effect.gen(function* () {
            const deleted = yield* run(
              db
                .delete(contacts)
                .where(
                  and(eq(contacts.workspaceId, workspaceId), eq(contacts.contactId, contactId)),
                )
                .returning({ id: contacts.contactId }),
            );
            if (deleted.length === 0) return false;
            yield* Effect.all(
              [
                run(db.delete(contactChannels).where(eq(contactChannels.contactId, contactId))),
                run(
                  db.delete(contactFieldValues).where(eq(contactFieldValues.contactId, contactId)),
                ),
              ],
              { discard: true },
            );
            return true;
          }),
        page: (workspaceId, filter, page) =>
          Effect.gen(function* () {
            const requestedTags = normalizeTags([
              ...(filter.tag === undefined ? [] : [filter.tag]),
              ...(filter.tags ?? []),
            ]);
            const needle = filter.search?.trim();
            const searchPattern =
              needle === undefined || needle === ""
                ? null
                : `%${needle.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
            const sortCol = sql`coalesce(${contacts.lastInteractionAt}, ${contacts.createdAt})`;
            const afterCond = Option.match(page.after, {
              onNone: () => [],
              onSome: (end) => {
                const iso = new Date(end.at).toISOString();
                return [
                  sql`(${sortCol} < ${iso}::timestamptz or (${sortCol} = ${iso}::timestamptz and ${contacts.contactId} < ${end.id}))`,
                ];
              },
            });
            const rows = yield* run(
              db
                .select()
                .from(contacts)
                .where(
                  and(
                    eq(contacts.workspaceId, workspaceId),
                    ...(filter.isSubscribed === undefined
                      ? []
                      : [eq(contacts.isSubscribed, filter.isSubscribed)]),
                    ...(filter.platform === undefined
                      ? []
                      : [
                          sql`exists (select 1 from ${contactChannels} where ${contactChannels.contactId} = ${contacts.contactId} and ${contactChannels.platform} = ${filter.platform})`,
                        ]),
                    ...(requestedTags.length === 0
                      ? []
                      : [
                          sql`${contacts.tags} ?| array[${sql.join(
                            requestedTags.map((t) => sql`${t}`),
                            sql`, `,
                          )}]::text[]`,
                        ]),
                    ...(searchPattern === null
                      ? []
                      : [
                          sql`(coalesce(${contacts.displayName}, '') ilike ${searchPattern} escape '\\' or coalesce(${contacts.email}, '') ilike ${searchPattern} escape '\\' or coalesce(${contacts.phone}, '') ilike ${searchPattern} escape '\\' or ${contacts.tags}::text ilike ${searchPattern} escape '\\' or exists (select 1 from ${contactChannels} where ${contactChannels.contactId} = ${contacts.contactId} and (${contactChannels.handle} ilike ${searchPattern} escape '\\' or coalesce(${contactChannels.displayName}, '') ilike ${searchPattern} escape '\\' or ${contactChannels.platformUserId} ilike ${searchPattern} escape '\\')))`,
                        ]),
                    ...afterCond,
                  ),
                )
                .orderBy(sql`${sortCol} desc`, desc(contacts.contactId))
                .limit(page.take + 1),
            );
            const hydrated = yield* hydrate(rows);
            return pageOf(hydrated, page.take, (row) => ({
              at: row.lastInteractionAt ?? row.createdAt,
              id: row.contactId,
            }));
          }),
        autocomplete: (workspaceId, query, limit) =>
          Effect.gen(function* () {
            const needle = query.trim();
            const searchPattern =
              needle === ""
                ? null
                : `%${needle.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
            const sortCol = sql`coalesce(${contacts.lastInteractionAt}, ${contacts.createdAt})`;
            const rows = yield* run(
              db
                .select()
                .from(contacts)
                .where(
                  and(
                    eq(contacts.workspaceId, workspaceId),
                    ...(searchPattern === null
                      ? []
                      : [
                          sql`(coalesce(${contacts.displayName}, '') ilike ${searchPattern} escape '\\' or coalesce(${contacts.email}, '') ilike ${searchPattern} escape '\\' or coalesce(${contacts.phone}, '') ilike ${searchPattern} escape '\\' or ${contacts.tags}::text ilike ${searchPattern} escape '\\' or exists (select 1 from ${contactChannels} where ${contactChannels.contactId} = ${contacts.contactId} and (${contactChannels.handle} ilike ${searchPattern} escape '\\' or coalesce(${contactChannels.displayName}, '') ilike ${searchPattern} escape '\\' or ${contactChannels.platformUserId} ilike ${searchPattern} escape '\\')))`,
                        ]),
                  ),
                )
                .orderBy(sql`${sortCol} desc`, desc(contacts.contactId))
                .limit(limit),
            );
            return yield* hydrate(rows);
          }),
        bulk: (workspaceId, contactIds, action, at) =>
          Effect.gen(function* () {
            const uniqueIds = [...new Set(contactIds)];
            if (uniqueIds.length === 0) return { affected: 0 };
            const rows = yield* run(
              db
                .select()
                .from(contacts)
                .where(
                  and(
                    eq(contacts.workspaceId, workspaceId),
                    inArray(contacts.contactId, uniqueIds),
                  ),
                ),
            );
            if (rows.length === 0) return { affected: 0 };
            const foundIds = rows.map((r) => r.contactId);
            switch (action._tag) {
              case "AddTags": {
                const updatedAt = dateOf(at);
                const updates = rows.map((row) => ({
                  contactId: row.contactId,
                  tags: JSON.stringify(normalizeTags([...row.tags, ...action.tags])),
                }));
                for (const part of chunked(updates)) {
                  const values = sql.join(
                    part.map((u) => sql`(${u.contactId}::text, ${u.tags}::jsonb)`),
                    sql`, `,
                  );
                  yield* run(
                    db.execute(
                      sql`UPDATE ${contacts} AS c SET tags = v.tags, updated_at = ${updatedAt} FROM (VALUES ${values}) AS v(contact_id, tags) WHERE c.contact_id = v.contact_id`,
                    ),
                  );
                }
                return { affected: rows.length };
              }
              case "RemoveTags": {
                const updatedAt = dateOf(at);
                const remove = new Set(normalizeTags(action.tags));
                const updates = rows.map((row) => ({
                  contactId: row.contactId,
                  tags: JSON.stringify(row.tags.filter((t) => !remove.has(t))),
                }));
                for (const part of chunked(updates)) {
                  const values = sql.join(
                    part.map((u) => sql`(${u.contactId}::text, ${u.tags}::jsonb)`),
                    sql`, `,
                  );
                  yield* run(
                    db.execute(
                      sql`UPDATE ${contacts} AS c SET tags = v.tags, updated_at = ${updatedAt} FROM (VALUES ${values}) AS v(contact_id, tags) WHERE c.contact_id = v.contact_id`,
                    ),
                  );
                }
                return { affected: rows.length };
              }
              case "SetSubscribed": {
                yield* run(
                  db
                    .update(contacts)
                    .set({ isSubscribed: action.isSubscribed, updatedAt: dateOf(at) })
                    .where(inArray(contacts.contactId, foundIds)),
                );
                return { affected: foundIds.length };
              }
              case "Delete": {
                yield* Effect.all(
                  [
                    run(db.delete(contacts).where(inArray(contacts.contactId, foundIds))),
                    run(
                      db
                        .delete(contactChannels)
                        .where(inArray(contactChannels.contactId, foundIds)),
                    ),
                    run(
                      db
                        .delete(contactFieldValues)
                        .where(inArray(contactFieldValues.contactId, foundIds)),
                    ),
                  ],
                  { discard: true },
                );
                return { affected: foundIds.length };
              }
            }
          }),
        linkParticipants: ({
          workspaceId,
          socialAccountId,
          platform,
          participants,
          interactedAt,
        }) =>
          Effect.gen(function* () {
            for (const participant of participants) {
              if (participant.platformId.trim() === "") continue;
              const existingCh = yield* run(
                db
                  .select()
                  .from(contactChannels)
                  .where(
                    and(
                      eq(contactChannels.workspaceId, workspaceId),
                      eq(contactChannels.platform, platform),
                      eq(contactChannels.platformUserId, participant.platformId),
                    ),
                  ),
              );
              const foundCh = existingCh[0];
              if (foundCh !== undefined) {
                yield* run(
                  db
                    .update(contactChannels)
                    .set({
                      socialAccountId,
                      handle: participant.handle || foundCh.handle,
                      displayName: participant.displayName ?? foundCh.displayName,
                    })
                    .where(
                      and(
                        eq(contactChannels.workspaceId, workspaceId),
                        eq(contactChannels.platform, platform),
                        eq(contactChannels.platformUserId, participant.platformId),
                      ),
                    ),
                );
                const iso = dateOf(interactedAt).toISOString();
                yield* run(
                  db
                    .update(contacts)
                    .set({
                      displayName: sql`coalesce(${contacts.displayName}, ${participant.displayName ?? (participant.handle || null)})`,
                      lastInteractionAt: sql`greatest(coalesce(${contacts.lastInteractionAt}, ${iso}::timestamptz), ${iso}::timestamptz)`,
                      updatedAt: dateOf(interactedAt),
                    })
                    .where(eq(contacts.contactId, foundCh.contactId)),
                );
              } else {
                const contactId = ContactId.make(`cnt_${randomUUID()}`);
                yield* run(
                  db.insert(contacts).values({
                    contactId,
                    workspaceId,
                    displayName: participant.displayName ?? (participant.handle || null),
                    email: null,
                    phone: null,
                    notes: null,
                    tags: [],
                    isSubscribed: true,
                    lastInteractionAt: dateOf(interactedAt),
                    createdAt: dateOf(interactedAt),
                    updatedAt: dateOf(interactedAt),
                  }),
                );
                yield* run(
                  db
                    .insert(contactChannels)
                    .values({
                      workspaceId,
                      platform,
                      platformUserId: participant.platformId,
                      contactId,
                      socialAccountId,
                      handle: participant.handle,
                      displayName: participant.displayName,
                      linkedAt: dateOf(interactedAt),
                    })
                    .onConflictDoNothing(),
                );
              }
            }
          }),
        participantKeysWithTags: (workspaceId, tags) =>
          Effect.gen(function* () {
            const wanted = normalizeTags(tags);
            if (wanted.length === 0) return [];
            const rows = yield* run(
              db
                .select({
                  platform: contactChannels.platform,
                  platformUserId: contactChannels.platformUserId,
                })
                .from(contactChannels)
                .innerJoin(contacts, eq(contacts.contactId, contactChannels.contactId))
                .where(
                  and(
                    eq(contacts.workspaceId, workspaceId),
                    sql`${contacts.tags} ?| array[${sql.join(
                      wanted.map((t) => sql`${t}`),
                      sql`, `,
                    )}]::text[]`,
                  ),
                ),
            );
            return [
              ...new Set(
                rows.map((r) =>
                  participantKeyOf(r.platform as ContactChannel["platform"], r.platformUserId),
                ),
              ),
            ];
          }),
        setFieldValue: (workspaceId, contactId, slug, value, at) =>
          Effect.gen(function* () {
            const existing = yield* loadOne(workspaceId, contactId);
            if (Option.isNone(existing)) return Option.none();
            yield* run(
              db
                .insert(contactFieldValues)
                .values({
                  contactId,
                  slug,
                  workspaceId,
                  value,
                  updatedAt: dateOf(at),
                })
                .onConflictDoUpdate({
                  target: [contactFieldValues.contactId, contactFieldValues.slug],
                  set: { value, updatedAt: dateOf(at) },
                }),
            );
            yield* run(
              db
                .update(contacts)
                .set({ updatedAt: dateOf(at) })
                .where(eq(contacts.contactId, contactId)),
            );
            return yield* loadOne(workspaceId, contactId);
          }),
        deleteFieldValue: (workspaceId, contactId, slug, at) =>
          Effect.gen(function* () {
            const existing = yield* loadOne(workspaceId, contactId);
            if (Option.isNone(existing)) return Option.none();
            yield* run(
              db
                .delete(contactFieldValues)
                .where(
                  and(
                    eq(contactFieldValues.contactId, contactId),
                    eq(contactFieldValues.slug, slug),
                  ),
                ),
            );
            yield* run(
              db
                .update(contacts)
                .set({ updatedAt: dateOf(at) })
                .where(eq(contacts.contactId, contactId)),
            );
            return yield* loadOne(workspaceId, contactId);
          }),
        listCustomFields: (workspaceId) =>
          run(
            db
              .select()
              .from(customFieldDefinitions)
              .where(eq(customFieldDefinitions.workspaceId, workspaceId))
              .orderBy(customFieldDefinitions.slug),
          ).pipe(Effect.map((rows) => rows.map(customFieldOf))),
        getCustomField: (workspaceId, fieldId) =>
          run(
            db
              .select()
              .from(customFieldDefinitions)
              .where(
                and(
                  eq(customFieldDefinitions.workspaceId, workspaceId),
                  eq(customFieldDefinitions.fieldId, fieldId),
                ),
              ),
          ).pipe(Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), customFieldOf))),
        getCustomFieldBySlug: (workspaceId, slug) =>
          run(
            db
              .select()
              .from(customFieldDefinitions)
              .where(
                and(
                  eq(customFieldDefinitions.workspaceId, workspaceId),
                  eq(customFieldDefinitions.slug, slug),
                ),
              ),
          ).pipe(Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), customFieldOf))),
        createCustomField: (definition) =>
          run(
            db
              .insert(customFieldDefinitions)
              .values({
                fieldId: definition.fieldId,
                workspaceId: definition.workspaceId,
                name: definition.name,
                slug: definition.slug,
                type: definition.type,
                description: definition.description,
                options: [...definition.options],
                createdAt: dateOf(definition.createdAt),
                updatedAt: dateOf(definition.updatedAt),
              })
              .onConflictDoNothing({
                target: [customFieldDefinitions.workspaceId, customFieldDefinitions.slug],
              })
              .returning(),
          ).pipe(Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), customFieldOf))),
        updateCustomField: (workspaceId, fieldId, patch, at) =>
          run(
            db
              .update(customFieldDefinitions)
              .set({
                ...(patch.name !== undefined ? { name: patch.name } : {}),
                ...(patch.description !== undefined ? { description: patch.description } : {}),
                ...(patch.options !== undefined ? { options: [...patch.options] } : {}),
                updatedAt: dateOf(at),
              })
              .where(
                and(
                  eq(customFieldDefinitions.workspaceId, workspaceId),
                  eq(customFieldDefinitions.fieldId, fieldId),
                ),
              )
              .returning(),
          ).pipe(Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), customFieldOf))),
        deleteCustomField: (workspaceId, fieldId) =>
          Effect.gen(function* () {
            const removed = yield* run(
              db
                .delete(customFieldDefinitions)
                .where(
                  and(
                    eq(customFieldDefinitions.workspaceId, workspaceId),
                    eq(customFieldDefinitions.fieldId, fieldId),
                  ),
                )
                .returning({ slug: customFieldDefinitions.slug }),
            );
            const first = removed[0];
            if (first === undefined) return false;
            yield* run(
              db
                .delete(contactFieldValues)
                .where(
                  and(
                    eq(contactFieldValues.workspaceId, workspaceId),
                    eq(contactFieldValues.slug, first.slug),
                  ),
                ),
            );
            return true;
          }),
        forgetSocialAccount: (socialAccountId) =>
          run(
            db.delete(contactChannels).where(eq(contactChannels.socialAccountId, socialAccountId)),
          ).pipe(Effect.asVoid),
        removeWorkspace: (workspaceId) =>
          Effect.all(
            [
              run(
                db
                  .delete(contactFieldValues)
                  .where(eq(contactFieldValues.workspaceId, workspaceId)),
              ),
              run(db.delete(contactChannels).where(eq(contactChannels.workspaceId, workspaceId))),
              run(
                db
                  .delete(customFieldDefinitions)
                  .where(eq(customFieldDefinitions.workspaceId, workspaceId)),
              ),
              run(db.delete(contacts).where(eq(contacts.workspaceId, workspaceId))),
            ],
            { discard: true },
          ),
      };
    }),
  );

/** The `BroadcastStore` on `inbox.broadcasts` and `inbox.broadcast_recipients`. */
export const DrizzleBroadcastStore = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    BroadcastStore,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);

      const zeroCounts = (): BroadcastCounts => ({
        total: 0,
        pending: 0,
        sending: 0,
        sent: 0,
        failed: 0,
        skipped: 0,
      });

      const countsByBroadcast = Effect.fn(function* (ids: ReadonlyArray<string>) {
        const map = new Map<string, BroadcastCounts>();
        if (ids.length === 0) return map;
        const rows = yield* run(
          db
            .select({
              broadcastId: broadcastRecipients.broadcastId,
              status: broadcastRecipients.status,
              count: sql<number>`count(*)::int`,
            })
            .from(broadcastRecipients)
            .where(inArray(broadcastRecipients.broadcastId, [...ids]))
            .groupBy(broadcastRecipients.broadcastId, broadcastRecipients.status),
        );
        for (const row of rows) {
          const cur = map.get(row.broadcastId) ?? zeroCounts();
          const n = Number(row.count);
          map.set(row.broadcastId, {
            total: cur.total + n,
            pending: cur.pending + (row.status === "pending" ? n : 0),
            sending: cur.sending + (row.status === "sending" ? n : 0),
            sent: cur.sent + (row.status === "sent" ? n : 0),
            failed: cur.failed + (row.status === "failed" ? n : 0),
            skipped: cur.skipped + (row.status === "skipped" ? n : 0),
          });
        }
        return map;
      });

      const hydrateBroadcasts = Effect.fn(function* (
        rows: ReadonlyArray<typeof broadcasts.$inferSelect>,
      ) {
        if (rows.length === 0) return [] as ReadonlyArray<BroadcastFact>;
        const counts = yield* countsByBroadcast(rows.map((r) => r.broadcastId));
        return rows.map((row): BroadcastFact => ({
          broadcastId: BroadcastId.make(row.broadcastId),
          workspaceId: WorkspaceId.make(row.workspaceId),
          socialAccountId: row.socialAccountId as SocialAccountId,
          platform: row.platform as Platform,
          name: row.name,
          text: row.text,
          ...(row.template === null
            ? {}
            : { template: row.template as NonNullable<BroadcastFact["template"]> }),
          tags: row.tags,
          status: row.status as BroadcastFact["status"],
          scheduledAt: utcOrNull(row.scheduledAt),
          startedAt: utcOrNull(row.startedAt),
          completedAt: utcOrNull(row.completedAt),
          counts: counts.get(row.broadcastId) ?? zeroCounts(),
          createdAt: utcOf(row.createdAt),
          updatedAt: utcOf(row.updatedAt),
        }));
      });

      const recipientOf = (
        row: typeof broadcastRecipients.$inferSelect,
      ): BroadcastRecipientFact => ({
        broadcastId: BroadcastId.make(row.broadcastId),
        workspaceId: WorkspaceId.make(row.workspaceId),
        contactId: ContactId.make(row.contactId),
        platformUserId: row.platformUserId,
        status: row.status as BroadcastRecipientFact["status"],
        platformMessageId: row.platformMessageId,
        failureReason: row.failureReason,
        sentAt: utcOrNull(row.sentAt),
        createdAt: utcOf(row.createdAt),
        updatedAt: utcOf(row.updatedAt),
      });

      const loadOne = (workspaceId: WorkspaceId, broadcastId: BroadcastId) =>
        run(
          db
            .select()
            .from(broadcasts)
            .where(
              and(eq(broadcasts.workspaceId, workspaceId), eq(broadcasts.broadcastId, broadcastId)),
            ),
        ).pipe(
          Effect.flatMap(hydrateBroadcasts),
          Effect.map((list) => Option.fromUndefinedOr(list[0])),
        );

      return {
        create: (broadcast) =>
          Effect.gen(function* () {
            const tags = normalizeTags(broadcast.tags);
            yield* run(
              db.insert(broadcasts).values({
                broadcastId: broadcast.broadcastId,
                workspaceId: broadcast.workspaceId,
                socialAccountId: broadcast.socialAccountId,
                platform: broadcast.platform,
                name: broadcast.name,
                text: broadcast.text,
                template: broadcast.template ?? null,
                tags,
                status: broadcast.status,
                scheduledAt: broadcast.scheduledAt === null ? null : dateOf(broadcast.scheduledAt),
                startedAt: broadcast.startedAt === null ? null : dateOf(broadcast.startedAt),
                completedAt: broadcast.completedAt === null ? null : dateOf(broadcast.completedAt),
                createdAt: dateOf(broadcast.createdAt),
                updatedAt: dateOf(broadcast.updatedAt),
              }),
            );
            return { ...broadcast, tags, counts: zeroCounts() };
          }),
        get: (workspaceId, broadcastId) => loadOne(workspaceId, broadcastId),
        update: (workspaceId, broadcastId, patch, at) =>
          Effect.gen(function* () {
            const existing = yield* loadOne(workspaceId, broadcastId);
            if (Option.isNone(existing)) return Option.none();
            yield* run(
              db
                .update(broadcasts)
                .set({
                  ...(patch.name !== undefined ? { name: patch.name } : {}),
                  ...(patch.text !== undefined ? { text: patch.text } : {}),
                  ...(patch.template !== undefined ? { template: patch.template } : {}),
                  ...(patch.tags !== undefined ? { tags: normalizeTags(patch.tags) } : {}),
                  updatedAt: dateOf(at),
                })
                .where(
                  and(
                    eq(broadcasts.workspaceId, workspaceId),
                    eq(broadcasts.broadcastId, broadcastId),
                  ),
                ),
            );
            return yield* loadOne(workspaceId, broadcastId);
          }),
        delete: (workspaceId, broadcastId) =>
          Effect.gen(function* () {
            const removed = yield* run(
              db
                .delete(broadcasts)
                .where(
                  and(
                    eq(broadcasts.workspaceId, workspaceId),
                    eq(broadcasts.broadcastId, broadcastId),
                  ),
                )
                .returning({ id: broadcasts.broadcastId }),
            );
            if (removed.length === 0) return false;
            yield* run(
              db
                .delete(broadcastRecipients)
                .where(eq(broadcastRecipients.broadcastId, broadcastId)),
            );
            return true;
          }),
        page: (workspaceId, filter, page) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(broadcasts)
                .where(
                  and(
                    eq(broadcasts.workspaceId, workspaceId),
                    ...(filter.status === undefined ? [] : [eq(broadcasts.status, filter.status)]),
                    ...(filter.socialAccountId === undefined
                      ? []
                      : [eq(broadcasts.socialAccountId, filter.socialAccountId)]),
                    ...(filter.platform === undefined
                      ? []
                      : [eq(broadcasts.platform, filter.platform)]),
                    ...afterPage(broadcasts.createdAt, broadcasts.broadcastId, page.after),
                  ),
                )
                .orderBy(desc(broadcasts.createdAt), desc(broadcasts.broadcastId))
                .limit(page.take + 1),
            );
            const hydrated = yield* hydrateBroadcasts(rows);
            return pageOf(hydrated, page.take, (row) => ({
              at: row.createdAt,
              id: row.broadcastId,
            }));
          }),
        addRecipients: (workspaceId, broadcastId, recipients, at) =>
          Effect.gen(function* () {
            let added = 0;
            const atDate = dateOf(at);
            const uniqueRecipients = dedupLast(recipients, (rec) => rec.contactId);
            for (const part of chunked(uniqueRecipients)) {
              const inserted = yield* run(
                db
                  .insert(broadcastRecipients)
                  .values(
                    part.map((rec) => ({
                      broadcastId,
                      contactId: rec.contactId,
                      workspaceId,
                      platformUserId: rec.platformUserId,
                      status: "pending",
                      platformMessageId: null,
                      failureReason: null,
                      sentAt: null,
                      createdAt: atDate,
                      updatedAt: atDate,
                    })),
                  )
                  .onConflictDoNothing({
                    target: [broadcastRecipients.broadcastId, broadcastRecipients.contactId],
                  })
                  .returning({ id: broadcastRecipients.contactId }),
              );
              added += inserted.length;
            }
            const counts = yield* countsByBroadcast([broadcastId]);
            return { added, total: counts.get(broadcastId)?.total ?? 0 };
          }),
        pageRecipients: (workspaceId, broadcastId, filter, page) =>
          run(
            db
              .select()
              .from(broadcastRecipients)
              .where(
                and(
                  eq(broadcastRecipients.workspaceId, workspaceId),
                  eq(broadcastRecipients.broadcastId, broadcastId),
                  ...(filter.status === undefined
                    ? []
                    : [eq(broadcastRecipients.status, filter.status)]),
                  ...afterPage(
                    broadcastRecipients.createdAt,
                    broadcastRecipients.contactId,
                    page.after,
                  ),
                ),
              )
              .orderBy(desc(broadcastRecipients.createdAt), desc(broadcastRecipients.contactId))
              .limit(page.take + 1),
          ).pipe(
            Effect.map((rows) =>
              pageOf(rows.map(recipientOf), page.take, (row) => ({
                at: row.createdAt,
                id: row.contactId,
              })),
            ),
          ),
        listPendingRecipients: (broadcastId) =>
          run(
            db
              .select()
              .from(broadcastRecipients)
              .where(
                and(
                  eq(broadcastRecipients.broadcastId, broadcastId),
                  eq(broadcastRecipients.status, "pending"),
                ),
              ),
          ).pipe(Effect.map((rows) => rows.map(recipientOf))),
        claimRecipient: (broadcastId, contactId, at) =>
          run(
            db
              .update(broadcastRecipients)
              .set({ status: "sending", updatedAt: dateOf(at) })
              .where(
                and(
                  eq(broadcastRecipients.broadcastId, broadcastId),
                  eq(broadcastRecipients.contactId, contactId),
                  eq(broadcastRecipients.status, "pending"),
                ),
              )
              .returning({ id: broadcastRecipients.contactId }),
          ).pipe(Effect.map((rows) => rows.length > 0)),
        settleRecipient: (broadcastId, contactId, outcome) =>
          run(
            db
              .update(broadcastRecipients)
              .set(
                outcome.status === "sent"
                  ? {
                      status: "sent",
                      platformMessageId: outcome.platformMessageId,
                      failureReason: null,
                      sentAt: dateOf(outcome.at),
                      updatedAt: dateOf(outcome.at),
                    }
                  : {
                      status: outcome.status,
                      failureReason: outcome.reason,
                      updatedAt: dateOf(outcome.at),
                    },
              )
              .where(
                and(
                  eq(broadcastRecipients.broadcastId, broadcastId),
                  eq(broadcastRecipients.contactId, contactId),
                  eq(broadcastRecipients.status, "sending"),
                ),
              ),
          ).pipe(Effect.asVoid),
        failStaleRecipients: (staleBefore, reason, at, broadcastId) =>
          run(
            db
              .update(broadcastRecipients)
              .set({
                status: "failed",
                failureReason: reason,
                updatedAt: dateOf(at),
              })
              .where(
                and(
                  ...(broadcastId === undefined
                    ? []
                    : [eq(broadcastRecipients.broadcastId, broadcastId)]),
                  eq(broadcastRecipients.status, "sending"),
                  lte(broadcastRecipients.updatedAt, dateOf(staleBefore)),
                ),
              )
              .returning({ id: broadcastRecipients.contactId }),
          ).pipe(Effect.map((rows) => rows.length)),
        claimBroadcast: (workspaceId, broadcastId, at) =>
          Effect.gen(function* () {
            const atDate = dateOf(at);
            const updated = yield* run(
              db
                .update(broadcasts)
                .set({
                  status: "sending",
                  startedAt: sql`coalesce(${broadcasts.startedAt}, ${atDate})`,
                  updatedAt: atDate,
                })
                .where(
                  and(
                    eq(broadcasts.workspaceId, workspaceId),
                    eq(broadcasts.broadcastId, broadcastId),
                    inArray(broadcasts.status, ["draft", "scheduled"]),
                  ),
                )
                .returning(),
            );
            const hydrated = yield* hydrateBroadcasts(updated);
            return Option.fromUndefinedOr(hydrated[0]);
          }),
        claimStaleBroadcast: (workspaceId, broadcastId, staleBefore, at) =>
          Effect.gen(function* () {
            const updated = yield* run(
              db
                .update(broadcasts)
                .set({ updatedAt: dateOf(at) })
                .where(
                  and(
                    eq(broadcasts.workspaceId, workspaceId),
                    eq(broadcasts.broadcastId, broadcastId),
                    eq(broadcasts.status, "sending"),
                    lte(broadcasts.updatedAt, dateOf(staleBefore)),
                  ),
                )
                .returning(),
            );
            const hydrated = yield* hydrateBroadcasts(updated);
            return Option.fromUndefinedOr(hydrated[0]);
          }),
        heartbeatSending: (workspaceId, broadcastId, at) =>
          run(
            db
              .update(broadcasts)
              .set({ updatedAt: dateOf(at) })
              .where(
                and(
                  eq(broadcasts.workspaceId, workspaceId),
                  eq(broadcasts.broadcastId, broadcastId),
                  eq(broadcasts.status, "sending"),
                ),
              )
              .returning({ id: broadcasts.broadcastId }),
          ).pipe(Effect.map((rows) => rows.length > 0)),
        setStatus: (workspaceId, broadcastId, status, fields) =>
          Effect.gen(function* () {
            if (fields.expectedStatuses !== undefined && fields.expectedStatuses.length === 0) {
              return Option.none();
            }
            const updated = yield* run(
              db
                .update(broadcasts)
                .set({
                  status,
                  ...(fields.scheduledAt !== undefined
                    ? {
                        scheduledAt:
                          fields.scheduledAt === null ? null : dateOf(fields.scheduledAt),
                      }
                    : {}),
                  ...(fields.startedAt !== undefined
                    ? { startedAt: fields.startedAt === null ? null : dateOf(fields.startedAt) }
                    : {}),
                  ...(fields.completedAt !== undefined
                    ? {
                        completedAt:
                          fields.completedAt === null ? null : dateOf(fields.completedAt),
                      }
                    : {}),
                  updatedAt: dateOf(fields.at),
                })
                .where(
                  and(
                    eq(broadcasts.workspaceId, workspaceId),
                    eq(broadcasts.broadcastId, broadcastId),
                    ...(fields.expectedStatuses === undefined
                      ? []
                      : [inArray(broadcasts.status, [...fields.expectedStatuses])]),
                  ),
                )
                .returning(),
            );
            const hydrated = yield* hydrateBroadcasts(updated);
            return Option.fromUndefinedOr(hydrated[0]);
          }),
        dueScheduled: (before, limit) =>
          run(
            db
              .select()
              .from(broadcasts)
              .where(
                and(
                  eq(broadcasts.status, "scheduled"),
                  lte(broadcasts.scheduledAt, dateOf(before)),
                ),
              )
              .orderBy(broadcasts.scheduledAt)
              .limit(limit),
          ).pipe(Effect.flatMap(hydrateBroadcasts)),
        staleSending: (staleBefore, limit) =>
          run(
            db
              .select()
              .from(broadcasts)
              .where(
                and(
                  eq(broadcasts.status, "sending"),
                  lte(broadcasts.updatedAt, dateOf(staleBefore)),
                ),
              )
              .orderBy(broadcasts.updatedAt)
              .limit(limit),
          ).pipe(Effect.flatMap(hydrateBroadcasts)),
        forgetSocialAccount: (socialAccountId) =>
          Effect.gen(function* () {
            const removed = yield* run(
              db
                .delete(broadcasts)
                .where(eq(broadcasts.socialAccountId, socialAccountId))
                .returning({ id: broadcasts.broadcastId }),
            );
            if (removed.length === 0) return;
            yield* run(
              db.delete(broadcastRecipients).where(
                inArray(
                  broadcastRecipients.broadcastId,
                  removed.map((r) => r.id),
                ),
              ),
            );
          }),
        removeWorkspace: (workspaceId) =>
          Effect.all(
            [
              run(
                db
                  .delete(broadcastRecipients)
                  .where(eq(broadcastRecipients.workspaceId, workspaceId)),
              ),
              run(db.delete(broadcasts).where(eq(broadcasts.workspaceId, workspaceId))),
            ],
            { discard: true },
          ),
      };
    }),
  );

/** Read-only inbox performance analytics over Postgres (`inbox.*` tables). */
const DrizzleInboxAnalyticsStore = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    InboxAnalyticsStore,
    Effect.gen(function* () {
      const { db, run } = yield* pool(url);
      const loadMessagesByConversations = Effect.fn(function* (
        conversationIds: ReadonlyArray<string>,
      ) {
        const grouped = new Map<string, Array<MessageTiming>>();
        if (conversationIds.length === 0) return grouped;
        const rows = yield* run(
          db
            .select({
              conversationId: messages.conversationId,
              fromSocialAccount: messages.fromSocialAccount,
              sentAt: messages.sentAt,
            })
            .from(messages)
            .where(inArray(messages.conversationId, [...conversationIds]))
            .orderBy(messages.sentAt),
        );
        for (const row of rows) {
          let list = grouped.get(row.conversationId);
          if (list === undefined) {
            list = [];
            grouped.set(row.conversationId, list);
          }
          list.push({ fromSocialAccount: row.fromSocialAccount, sentAt: utcOf(row.sentAt) });
        }
        return grouped;
      });

      return {
        events: (workspaceId, filter) =>
          Effect.gen(function* () {
            const fromDate = dateOf(filter.fromUtc);
            const toDate = dateOf(filter.toUtcExclusive);

            const [dmRows, commentRows, reviewRows, mentionRows] = yield* Effect.all([
              run(
                db
                  .select({
                    socialAccountId: conversations.socialAccountId,
                    platform: conversations.platform,
                    fromSocialAccount: messages.fromSocialAccount,
                    sentAt: messages.sentAt,
                  })
                  .from(messages)
                  .innerJoin(
                    conversations,
                    eq(messages.conversationId, conversations.conversationId),
                  )
                  .where(
                    and(
                      eq(conversations.workspaceId, workspaceId),
                      gte(messages.sentAt, fromDate),
                      lt(messages.sentAt, toDate),
                      filter.socialAccountId === undefined
                        ? undefined
                        : eq(conversations.socialAccountId, filter.socialAccountId),
                      filter.platform === undefined
                        ? undefined
                        : eq(conversations.platform, filter.platform),
                    ),
                  ),
              ),
              run(
                db
                  .select({
                    socialAccountId: comments.socialAccountId,
                    platform: threads.platform,
                    writtenAt: comments.writtenAt,
                  })
                  .from(comments)
                  .leftJoin(threads, eq(comments.threadId, threads.threadId))
                  .where(
                    and(
                      eq(comments.workspaceId, workspaceId),
                      eq(comments.shown, true),
                      gte(comments.writtenAt, fromDate),
                      lt(comments.writtenAt, toDate),
                      filter.socialAccountId === undefined
                        ? undefined
                        : eq(comments.socialAccountId, filter.socialAccountId),
                      filter.platform === undefined
                        ? undefined
                        : eq(threads.platform, filter.platform),
                    ),
                  ),
              ),
              run(
                db
                  .select({
                    socialAccountId: reviews.socialAccountId,
                    platform: reviews.platform,
                    updatedAt: reviews.updatedAt,
                  })
                  .from(reviews)
                  .where(
                    and(
                      eq(reviews.workspaceId, workspaceId),
                      gte(reviews.updatedAt, fromDate),
                      lt(reviews.updatedAt, toDate),
                      filter.socialAccountId === undefined
                        ? undefined
                        : eq(reviews.socialAccountId, filter.socialAccountId),
                      filter.platform === undefined
                        ? undefined
                        : eq(reviews.platform, filter.platform),
                    ),
                  ),
              ),
              run(
                db
                  .select({
                    socialAccountId: mentions.socialAccountId,
                    platform: mentions.platform,
                    mentionedAt: mentions.mentionedAt,
                  })
                  .from(mentions)
                  .where(
                    and(
                      eq(mentions.workspaceId, workspaceId),
                      gte(mentions.mentionedAt, fromDate),
                      lt(mentions.mentionedAt, toDate),
                      filter.socialAccountId === undefined
                        ? undefined
                        : eq(mentions.socialAccountId, filter.socialAccountId),
                      filter.platform === undefined
                        ? undefined
                        : eq(mentions.platform, filter.platform),
                    ),
                  ),
              ),
            ]);

            const out: Array<InboxActivityEvent> = [];
            for (const r of dmRows) {
              out.push({
                kind: r.fromSocialAccount ? "dm_outbound" : "dm_inbound",
                socialAccountId: r.socialAccountId as SocialAccountId,
                platform: r.platform as Platform,
                at: utcOf(r.sentAt),
              });
            }
            for (const r of commentRows) {
              const platform = (r.platform ?? "facebook") as Platform;
              if (filter.platform !== undefined && platform !== filter.platform) continue;
              out.push({
                kind: "comment",
                socialAccountId: r.socialAccountId as SocialAccountId,
                platform,
                at: utcOf(r.writtenAt),
              });
            }
            for (const r of reviewRows) {
              out.push({
                kind: "review",
                socialAccountId: r.socialAccountId as SocialAccountId,
                platform: r.platform as Platform,
                at: utcOf(r.updatedAt),
              });
            }
            for (const r of mentionRows) {
              out.push({
                kind: "mention",
                socialAccountId: r.socialAccountId as SocialAccountId,
                platform: r.platform as Platform,
                at: utcOf(r.mentionedAt),
              });
            }
            return out;
          }),

        conversations: (workspaceId, filter) =>
          Effect.gen(function* () {
            const convRows = yield* run(
              db
                .select({
                  conversationId: conversations.conversationId,
                  workspaceId: conversations.workspaceId,
                  socialAccountId: conversations.socialAccountId,
                  platform: conversations.platform,
                  status: conversations.status,
                  lastMessageAt: conversations.lastMessageAt,
                })
                .from(conversations)
                .where(
                  and(
                    eq(conversations.workspaceId, workspaceId),
                    gte(conversations.lastMessageAt, dateOf(filter.fromUtc)),
                    filter.socialAccountId === undefined
                      ? undefined
                      : eq(conversations.socialAccountId, filter.socialAccountId),
                    filter.platform === undefined
                      ? undefined
                      : eq(conversations.platform, filter.platform),
                    filter.status === undefined
                      ? undefined
                      : eq(conversations.status, filter.status),
                  ),
                )
                .orderBy(desc(conversations.lastMessageAt), desc(conversations.conversationId)),
            );
            if (convRows.length === 0) return [] as ReadonlyArray<ConversationAnalyticsRecord>;
            const grouped = yield* loadMessagesByConversations(
              convRows.map((c) => c.conversationId),
            );
            const fromMs = DateTime.toEpochMillis(filter.fromUtc);
            const toMs = DateTime.toEpochMillis(filter.toUtcExclusive);
            const out: Array<ConversationAnalyticsRecord> = [];
            for (const c of convRows) {
              const msgs = grouped.get(c.conversationId) ?? [];
              const lastMs = c.lastMessageAt.getTime();
              const hasActivity =
                (lastMs >= fromMs && lastMs < toMs) ||
                msgs.some((m) => {
                  const t = DateTime.toEpochMillis(m.sentAt);
                  return t >= fromMs && t < toMs;
                });
              if (!hasActivity) continue;
              out.push({
                conversationId: ConversationId.make(c.conversationId),
                workspaceId: WorkspaceId.make(c.workspaceId),
                socialAccountId: c.socialAccountId as SocialAccountId,
                platform: c.platform as Platform,
                status: (c.status === "archived"
                  ? "archived"
                  : "active") as ConversationAnalyticsRecord["status"],
                lastMessageAt: utcOf(c.lastMessageAt),
                messages: msgs,
              });
            }
            return out;
          }),

        conversation: (workspaceId, conversationId) =>
          Effect.gen(function* () {
            const [c] = yield* run(
              db
                .select({
                  conversationId: conversations.conversationId,
                  workspaceId: conversations.workspaceId,
                  socialAccountId: conversations.socialAccountId,
                  platform: conversations.platform,
                  status: conversations.status,
                  lastMessageAt: conversations.lastMessageAt,
                })
                .from(conversations)
                .where(
                  and(
                    eq(conversations.workspaceId, workspaceId),
                    eq(conversations.conversationId, conversationId),
                  ),
                )
                .limit(1),
            );
            if (c === undefined) return Option.none();
            const grouped = yield* loadMessagesByConversations([c.conversationId]);
            return Option.some({
              conversationId: ConversationId.make(c.conversationId),
              workspaceId: WorkspaceId.make(c.workspaceId),
              socialAccountId: c.socialAccountId as SocialAccountId,
              platform: c.platform as Platform,
              status: (c.status === "archived"
                ? "archived"
                : "active") as ConversationAnalyticsRecord["status"],
              lastMessageAt: utcOf(c.lastMessageAt),
              messages: grouped.get(c.conversationId) ?? [],
            });
          }),
      };
    }),
  );

/** Every store of the inbox on Postgres, once the migrations ran (the caller provides `migrate`, as `DrizzleStores` does). */
export const DrizzleInboxStores = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.mergeAll(
    DrizzleThreadIndex(url),
    DrizzleCommentStore(url),
    DrizzleReviewStore(url),
    DrizzleMentionStore(url),
    DrizzleContactStore(url),
    DrizzleBroadcastStore(url),
    DrizzleConversationStore(url),
    DrizzleInboxAnalyticsStore(url),
    DrizzleMailboxIndex(url),
    DrizzleMatchIndex(url),
    DrizzleReviewLocations(url),
  );
