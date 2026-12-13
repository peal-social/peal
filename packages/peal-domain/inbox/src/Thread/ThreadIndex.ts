import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { type CommentRows, unanswered } from "../Comment/CommentStore.ts";
import { afterEnd, cursorOf, newestFirst, type PageEnd } from "../Page.ts";
import { Platform } from "../Platform.ts";
import { ThreadId } from "./Thread.id.ts";

/**
 * A thread as the comments sweep finds it: whose it is, the post on its
 * platform, and when it is due (null once it ended).
 */
export const DueRow = Schema.Struct({
  threadId: ThreadId,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  platform: Platform,
  postId: Schema.NullOr(PostId),
  platformPostId: Schema.String,
  publishedAt: Schema.DateTimeUtc,
  nextReadAt: Schema.NullOr(Schema.DateTimeUtc),
  isAd: Schema.optionalKey(Schema.Boolean),
  adId: Schema.NullOr(Schema.String).pipe(Schema.optionalKey),
});
export type DueRow = typeof DueRow.Type;

/** Whether a thread is still read. */
export const ThreadStatus = Schema.Literals(["reading", "ended"]);
export type ThreadStatus = typeof ThreadStatus.Type;

/** Whether a thread still has open (unarchived) comments or is archived. */
export const InboxThreadStatus = Schema.Literals(["open", "archived"]);
export type InboxThreadStatus = typeof InboxThreadStatus.Type;

/** Which of a workspace's threads a page holds: every one, or those matching filters. */
export interface ThreadFilter {
  readonly status?: ThreadStatus;
  readonly socialAccountId?: SocialAccountId;
  readonly threadId?: ThreadId;
  readonly postId?: PostId;
  readonly platformPostId?: string;
  readonly platform?: Platform;
  readonly isAd?: boolean;
  readonly adId?: string;
  readonly minComments?: number;
  readonly since?: DateTime.Utc;
  readonly inboxStatus?: InboxThreadStatus;
  /** Only the threads with a comment nobody answered or archived (true), or only those without (false). */
  readonly waiting?: boolean;
}

/** A thread on its workspace's list: its post, whether it is read, and how many of its comments wait. */
export const ThreadRow = Schema.Struct({
  threadId: ThreadId,
  socialAccountId: SocialAccountId,
  platform: Platform,
  postId: Schema.NullOr(PostId),
  platformPostId: Schema.String,
  isAd: Schema.Boolean,
  adId: Schema.NullOr(Schema.String),
  publishedAt: Schema.DateTimeUtc,
  status: ThreadStatus,
  /** The comments others wrote that the platform still shows. */
  comments: Schema.Int,
  /** Those of them nobody archived. */
  openComments: Schema.Int,
  /** Those of them nobody answered (a reply that went out or may have, or the account's own answer on the platform) or archived. */
  unanswered: Schema.Int,
  lastCommentAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type ThreadRow = typeof ThreadRow.Type;

/**
 * When each thread is due, outside the model: the `Schedule` projection
 * writes it and the `Due` query reads it, for the server's comments sweep;
 * the `Threads` query lists a workspace's threads from it, with their
 * comments' counts from the comments' store. Production keeps it in
 * Postgres; stories in memory. A row written again converges on the last
 * event's value; a thread ended or removed is never due.
 */
export class ThreadIndex extends Context.Service<
  ThreadIndex,
  {
    readonly follow: (row: DueRow) => Effect.Effect<void>;
    readonly reschedule: (
      threadId: ThreadId,
      nextReadAt: DateTime.Utc | null,
    ) => Effect.Effect<void>;
    readonly tagAd: (threadId: ThreadId, adId: string) => Effect.Effect<void>;
    readonly remove: (threadId: ThreadId) => Effect.Effect<void>;
    /** The threads due at `before`, those that waited longest first, at most `limit`. */
    readonly due: (before: DateTime.Utc, limit: number) => Effect.Effect<ReadonlyArray<DueRow>>;
    /** One thread's row, to check whose it is. */
    readonly get: (threadId: ThreadId) => Effect.Effect<Option.Option<DueRow>>;
    /** One page of a workspace's threads, newest post first, those `filter` keeps. */
    readonly page: (
      workspaceId: WorkspaceId,
      filter: ThreadFilter,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<ThreadRow>>;
  }
>()("Peal/Inbox/ThreadIndex") {}

const ms = DateTime.toEpochMillis;

/** An index in memory over `rows`, counting comments in `comments`, for stories and tests. */
export const memoryThreadIndexOf = (rows: Map<string, DueRow>, comments: CommentRows) =>
  Layer.succeed(ThreadIndex, {
    follow: (row) => Effect.sync(() => void rows.set(row.threadId, row)),
    reschedule: (threadId, nextReadAt) =>
      Effect.sync(() => {
        const row = rows.get(threadId);
        if (row !== undefined) rows.set(threadId, { ...row, nextReadAt });
      }),
    tagAd: (threadId, adId) =>
      Effect.sync(() => {
        const row = rows.get(threadId);
        if (row !== undefined) rows.set(threadId, { ...row, isAd: true, adId });
      }),
    remove: (threadId) => Effect.sync(() => void rows.delete(threadId)),
    due: (before, limit) =>
      Effect.sync(() =>
        [...rows.values()]
          .filter((row) => row.nextReadAt !== null && ms(row.nextReadAt) <= ms(before))
          .sort((a, b) => ms(a.nextReadAt!) - ms(b.nextReadAt!))
          .slice(0, limit),
      ),
    get: (threadId) => Effect.sync(() => Option.fromUndefinedOr(rows.get(threadId))),
    page: (workspaceId, filter, page) =>
      Effect.sync(() => {
        const all = rows
          .values()
          .filter((row) => row.workspaceId === workspaceId)
          .map((row): ThreadRow => {
            const own = [...comments.facts.values()].filter(
              (fact) => fact.threadId === row.threadId,
            );
            const others = own.filter(
              (fact) => fact.shown && fact.expiredAt === null && !fact.fromSocialAccount,
            );
            let last: DateTime.Utc | null = null;
            for (const fact of others)
              if (last === null || ms(fact.writtenAt) > ms(last)) last = fact.writtenAt;
            const openComments = others.filter(
              (fact) => comments.marks.get(fact.commentId)?.archived !== true,
            ).length;
            return {
              threadId: row.threadId,
              socialAccountId: row.socialAccountId,
              platform: row.platform,
              postId: row.postId,
              platformPostId: row.platformPostId,
              isAd: row.isAd === true,
              adId: row.adId ?? null,
              publishedAt: row.publishedAt,
              status: row.nextReadAt === null ? "ended" : "reading",
              comments: others.length,
              openComments,
              unanswered: others.filter((fact) =>
                unanswered(fact, own, comments.marks.get(fact.commentId)),
              ).length,
              lastCommentAt: last,
            };
          })
          .filter((row) => {
            const threadInboxStatus: InboxThreadStatus =
              row.openComments > 0 || (row.comments === 0 && row.status === "reading")
                ? "open"
                : "archived";
            const activityAt = row.lastCommentAt ?? row.publishedAt;
            return (
              (filter.status === undefined || row.status === filter.status) &&
              (filter.socialAccountId === undefined ||
                row.socialAccountId === filter.socialAccountId) &&
              (filter.threadId === undefined || row.threadId === filter.threadId) &&
              (filter.postId === undefined || row.postId === filter.postId) &&
              (filter.platformPostId === undefined ||
                row.platformPostId === filter.platformPostId) &&
              (filter.platform === undefined || row.platform === filter.platform) &&
              (filter.isAd === undefined || row.isAd === filter.isAd) &&
              (filter.adId === undefined || row.adId === filter.adId) &&
              (filter.minComments === undefined || row.comments >= filter.minComments) &&
              (filter.since === undefined || ms(activityAt) >= ms(filter.since)) &&
              (filter.inboxStatus === undefined || threadInboxStatus === filter.inboxStatus) &&
              (filter.waiting === undefined || row.unanswered > 0 === filter.waiting)
            );
          })
          .map((row) => ({ at: row.publishedAt, id: row.threadId, row }))
          .toArray()
          .sort(newestFirst)
          .filter((entry) =>
            Option.match(page.after, { onNone: () => true, onSome: (end) => afterEnd(end)(entry) }),
          );
        const entries = all.slice(0, page.take);
        const last = entries.at(-1);
        return {
          entries: entries.map((entry) => entry.row),
          cursor: all.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
  });

/** An index in memory over no comments, for stories that list nothing. */
export const memoryThreadIndex = () =>
  memoryThreadIndexOf(new Map(), { facts: new Map(), marks: new Map() });
