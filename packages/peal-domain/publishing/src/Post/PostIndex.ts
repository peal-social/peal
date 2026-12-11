import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { pageCursor } from "peal-domain-shared/PageCursor";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { QueueId } from "../Queue/Slot.id.ts";
import { TagId } from "../Tag/Tag.id.ts";
import { maxFirstLine } from "./FirstLine.ts";

/** Where a post stands on the list: its status, by the names of `Status`. */
export const Listed = Schema.Literals([
  "draft",
  "pendingApproval",
  "scheduled",
  "publishing",
  "finished",
  "cancelled",
]);
export type Listed = typeof Listed.Type;

/** How a finished post ended, as `Status` names it. */
export const Result = Schema.Literals([
  "published",
  "partiallyPublished",
  "unconfirmed",
  "failed",
  "cancelled",
]);
export type Result = typeof Result.Type;

/**
 * How a list is ordered: by when each post was written, or by its time
 * (when it goes or went out), newest or oldest first. A list ordered by
 * time leaves out the posts that have none, as drafts never given one.
 */
export const Sort = Schema.Literals(["createdDesc", "createdAsc", "scheduledDesc", "scheduledAsc"]);
export type Sort = typeof Sort.Type;

/**
 * One post on its workspace's list. Of its text it keeps only its first
 * line, bounded (`firstLineOf`), for a calendar to show without reading
 * every post: the rest is in its `Details`. Every erasure of a post takes
 * its row, so its first line goes with it. A row written before the index
 * kept first lines has none until `fillFirstLines` fills it.
 */
export const PostRow = Schema.Struct({
  postId: PostId,
  workspaceId: WorkspaceId,
  status: Listed,
  result: Schema.NullOr(Result),
  /** When it goes or went out; null for a draft that never had a time. */
  scheduledAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
  /** The social accounts it goes or went to, without those taken off it. */
  socialAccountIds: Schema.Array(SocialAccountId),
  /** Its tags, by id: one removed since may still be listed. */
  tagIds: Schema.Array(TagId),
  /** The queue whose slot gave it its time, kept once it went out; null for a time given by hand. */
  queueId: Schema.NullOr(QueueId),
  /** The first line of its first part (`firstLineOf`); null when that part has no text, or while not yet known. */
  firstLine: Schema.NullOr(Schema.String.check(Schema.isMaxLength(maxFirstLine))).annotate({
    description:
      "The first line of the post's first part that shows something, its spaces made one, at most 120 UTF-16 units, cut between characters; null for a post with only files, or for an older post until its first line is filled.",
  }),
});
export type PostRow = typeof PostRow.Type;

/** One of a post's targets, as the index keeps it to take one off. */
export interface IndexedTarget {
  readonly targetId: PostTargetId;
  readonly socialAccountId: SocialAccountId;
}

/** What a change of a post writes: the fields it moves; `targets` sets its social accounts. */
export type PostChange = Partial<
  Pick<PostRow, "status" | "result" | "scheduledAt" | "tagIds" | "queueId" | "firstLine">
> & {
  readonly targets?: ReadonlyArray<IndexedTarget>;
};

/**
 * Which of a workspace's posts a list holds: every condition given holds.
 * A list of ids matches a post that has one of them at least; an empty one
 * matches none. The time range is on the post's time, from `from`
 * included to `before` excluded, and leaves out the posts with none.
 */
export interface PostFilter {
  readonly status?: Listed;
  readonly statuses?: ReadonlyArray<Listed>;
  readonly result?: Result;
  readonly socialAccountIds?: ReadonlyArray<SocialAccountId>;
  readonly tagIds?: ReadonlyArray<TagId>;
  readonly queueIds?: ReadonlyArray<QueueId>;
  readonly from?: DateTime.Utc;
  readonly before?: DateTime.Utc;
  readonly sort?: Sort;
}

/**
 * Where a page ends: the order it was read in, the last post's instant
 * by that order (its creation, or its time), then its id, which breaks
 * ties. A page never repeats nor skips a post, whatever is written meanwhile.
 */
const PageEnd = Schema.Struct({ sort: Sort, at: Schema.Finite, id: Schema.String });
export type PageEnd = typeof PageEnd.Type;
const PageCursor = pageCursor(PageEnd);

const isByTime = (sort: Sort): boolean => sort === "scheduledDesc" || sort === "scheduledAsc";
const isAscending = (sort: Sort): boolean => sort === "createdAsc" || sort === "scheduledAsc";

/** The instant a row is ordered by: its time when the list is ordered by it, else when it was written. */
export const instantOf = (row: PostRow, sort: Sort): number =>
  DateTime.toEpochMillis(isByTime(sort) ? (row.scheduledAt ?? row.createdAt) : row.createdAt);

export const cursorOf = (row: PostRow, sort: Sort = "createdDesc"): string =>
  PageCursor.encode({ sort, at: instantOf(row, sort), id: row.postId });

/** Where the next page starts; none for a string that is no cursor of this list. */
export const parseCursor = Schema.decodeUnknownOption(PageCursor.codec);

/**
 * Every workspace's posts, outside the model: the `PostLedger` projection
 * writes it and the `List` query reads it. Production backs it with
 * Postgres; stories and tests with memory.
 */
export class PostIndex extends Context.Service<
  PostIndex,
  {
    /** Keeps a post just written, with its targets; one the index has stays as it is. */
    readonly insert: (row: PostRow, targets: ReadonlyArray<IndexedTarget>) => Effect.Effect<void>;
    /** Moves a post; an unknown post changes nothing. A first line given is known from then on. */
    readonly update: (postId: PostId, change: PostChange) => Effect.Effect<void>;
    /** Takes one target off a post: its social account no longer lists it. */
    readonly dropTarget: (postId: PostId, targetId: PostTargetId) => Effect.Effect<void>;
    /**
     * Up to `take` posts whose first line is not known yet (rows written
     * before the index kept first lines), by id, after `after` when given.
     */
    readonly unknownFirstLines: (
      after: Option.Option<PostId>,
      take: number,
    ) => Effect.Effect<ReadonlyArray<PostId>>;
    /**
     * Fills a post's first line if it is still not known: a row written
     * since, or gone, is left as it is, so this never brings back a deleted
     * post nor undoes a later edit. Whether it wrote.
     */
    readonly learnFirstLine: (postId: PostId, firstLine: string | null) => Effect.Effect<boolean>;
    /** Forgets a deleted post. */
    readonly remove: (postId: PostId) => Effect.Effect<void>;
    /** One page of a workspace's posts that the filter holds, in its order (newest written first unless it says). */
    readonly page: (
      workspaceId: WorkspaceId,
      filter: PostFilter,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<PostRow>>;
    /**
     * The posts still waiting for their time, in every workspace, whose
     * time is from `from` (when given) and before `to`: how many, and the
     * first `take` of them, soonest first. The staff's read of the
     * server's health.
     */
    readonly waiting: (
      range: { readonly from: Option.Option<DateTime.Utc>; readonly to: DateTime.Utc },
      take: number,
    ) => Effect.Effect<{ readonly total: number; readonly entries: ReadonlyArray<PostRow> }>;
  }
>()("Peal/Publishing/PostIndex") {}

/** Whether a row is a post waiting for its time, from `from` and before `to`. */
export const waitsWithin =
  (range: { readonly from: Option.Option<DateTime.Utc>; readonly to: DateTime.Utc }) =>
  (row: PostRow): boolean => {
    const at = row.scheduledAt;
    return (
      row.status === "scheduled" &&
      at !== null &&
      DateTime.isLessThan(at, range.to) &&
      Option.match(range.from, {
        onNone: () => true,
        onSome: (from) => !DateTime.isLessThan(at, from),
      })
    );
  };

const anyOf = <A>(wanted: ReadonlyArray<A> | undefined, has: ReadonlyArray<A>): boolean =>
  wanted === undefined || wanted.some((id) => has.includes(id));

/** Whether the filter holds a row: what the memory index applies, as the store's query does. */
export const holds =
  (filter: PostFilter) =>
  (row: PostRow): boolean => {
    const sort = filter.sort ?? "createdDesc";
    const at = row.scheduledAt === null ? null : DateTime.toEpochMillis(row.scheduledAt);
    const ranged = filter.from !== undefined || filter.before !== undefined || isByTime(sort);
    return (
      (filter.status === undefined || row.status === filter.status) &&
      (filter.statuses === undefined || filter.statuses.includes(row.status)) &&
      (filter.result === undefined || row.result === filter.result) &&
      anyOf(filter.socialAccountIds, row.socialAccountIds) &&
      anyOf(filter.tagIds, row.tagIds) &&
      (filter.queueIds === undefined ||
        (row.queueId !== null && filter.queueIds.includes(row.queueId))) &&
      (!ranged || at !== null) &&
      (filter.from === undefined || (at !== null && at >= DateTime.toEpochMillis(filter.from))) &&
      (filter.before === undefined || (at !== null && at < DateTime.toEpochMillis(filter.before)))
    );
  };

/** The order of a sort, then by id the same way. */
export const ordered =
  (sort: Sort) =>
  (a: PostRow, b: PostRow): number => {
    const sign = isAscending(sort) ? 1 : -1;
    const byAt = instantOf(a, sort) - instantOf(b, sort);
    return sign * (byAt !== 0 ? byAt : a.postId < b.postId ? -1 : a.postId > b.postId ? 1 : 0);
  };

/** Whether a row comes after where a page ended, in that page's order. */
export const comesAfter =
  (end: PageEnd) =>
  (row: PostRow): boolean => {
    const at = instantOf(row, end.sort);
    const later = isAscending(end.sort)
      ? at > end.at || (at === end.at && row.postId > end.id)
      : at < end.at || (at === end.at && row.postId < end.id);
    return later;
  };

/**
 * An index in memory, for stories and tests. `written` are rows kept
 * before the index kept first lines: none is known.
 */
export const memoryPostIndex = (written: ReadonlyArray<PostRow> = []) => {
  const rows = new Map<string, PostRow>(
    written.map((row) => [row.postId, { ...row, firstLine: null }]),
  );
  const targets = new Map<string, ReadonlyArray<IndexedTarget>>();
  const unknown = new Set<string>(written.map((row) => row.postId));
  return Layer.succeed(PostIndex, {
    insert: (row, kept) =>
      Effect.sync(() => {
        if (rows.has(row.postId)) return;
        rows.set(row.postId, {
          ...row,
          socialAccountIds: kept.map((target) => target.socialAccountId),
        });
        targets.set(row.postId, kept);
      }),
    update: (postId, { targets: moved, ...change }) =>
      Effect.sync(() => {
        const row = rows.get(postId);
        if (row === undefined) return;
        rows.set(postId, {
          ...row,
          ...change,
          ...(moved === undefined
            ? {}
            : { socialAccountIds: moved.map((target) => target.socialAccountId) }),
        });
        if (moved !== undefined) targets.set(postId, moved);
        if (change.firstLine !== undefined) unknown.delete(postId);
      }),
    dropTarget: (postId, targetId) =>
      Effect.sync(() => {
        const row = rows.get(postId);
        if (row === undefined) return;
        const left = (targets.get(postId) ?? []).filter((target) => target.targetId !== targetId);
        targets.set(postId, left);
        rows.set(postId, {
          ...row,
          socialAccountIds: left.map((target) => target.socialAccountId),
        });
      }),
    remove: (postId) =>
      Effect.sync(() => {
        rows.delete(postId);
        targets.delete(postId);
        unknown.delete(postId);
      }),
    unknownFirstLines: (after, take) =>
      Effect.sync(() =>
        [...unknown]
          .filter((id) => Option.match(after, { onNone: () => true, onSome: (end) => id > end }))
          .sort()
          .slice(0, take)
          .map((id) => PostId.make(id)),
      ),
    learnFirstLine: (postId, firstLine) =>
      Effect.sync(() => {
        const row = rows.get(postId);
        if (row === undefined || !unknown.has(postId)) return false;
        rows.set(postId, { ...row, firstLine });
        unknown.delete(postId);
        return true;
      }),
    page: (workspaceId, filter, page) =>
      Effect.sync(() => {
        const sort = filter.sort ?? "createdDesc";
        const found = [...rows.values()]
          .filter((row) => row.workspaceId === workspaceId && holds(filter)(row))
          .sort(ordered(sort))
          .filter(Option.match(page.after, { onNone: () => () => true, onSome: comesAfter }));
        const entries = found.slice(0, page.take);
        const last = entries.at(-1);
        return {
          entries,
          cursor: found.length > page.take && last !== undefined ? cursorOf(last, sort) : null,
        };
      }),
    waiting: (range, take) =>
      Effect.sync(() => {
        const found = [...rows.values()]
          .filter(waitsWithin(range))
          .sort(
            (a, b) =>
              DateTime.toEpochMillis(a.scheduledAt ?? a.createdAt) -
                DateTime.toEpochMillis(b.scheduledAt ?? b.createdAt) ||
              (a.postId < b.postId ? -1 : a.postId > b.postId ? 1 : 0),
          );
        return { total: found.length, entries: found.slice(0, take) };
      }),
  });
};

/** A fresh index in memory each time it is built. */
export const MemoryPostIndex = Layer.suspend(() => memoryPostIndex());
