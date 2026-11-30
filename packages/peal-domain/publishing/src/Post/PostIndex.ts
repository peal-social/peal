import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** Where a post stands on the list: its status, by the names of `Status`. */
export const Listed = Schema.Literals(["draft", "pendingApproval", "scheduled", "publishing", "finished", "cancelled"]);
export type Listed = typeof Listed.Type;

/** How a finished post ended, as `Status` names it. */
export const Result = Schema.Literals(["published", "partiallyPublished", "unconfirmed", "failed", "cancelled"]);

/** One post on its workspace's list: never its text, which its `Details` holds. */
export const PostRow = Schema.Struct({
  postId: PostId,
  workspaceId: WorkspaceId,
  status: Listed,
  result: Schema.NullOr(Result),
  /** When it goes or went out; null for a draft that never had a time. */
  scheduledAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
});
export type PostRow = typeof PostRow.Type;

/** What a change of a post writes: the fields it moves. */
export type PostChange = Partial<Pick<PostRow, "status" | "result" | "scheduledAt">>;

/** Where a page ends, newest first: the last post's time, then its id. */
const PageEnd = Schema.Struct({ createdAt: Schema.Number, id: Schema.String });
export type PageEnd = typeof PageEnd.Type;
const PageCursor = Schema.StringFromBase64Url.pipe(Schema.decodeTo(Schema.fromJsonString(PageEnd)));

export const cursorOf = (row: PostRow): string =>
  Schema.encodeSync(PageCursor)({ createdAt: DateTime.toEpochMillis(row.createdAt), id: row.postId });

/** Where the next page starts; none for a string that is no cursor of this list. */
export const parseCursor = Schema.decodeUnknownOption(PageCursor);

/**
 * Every workspace's posts, outside the model: the `PostLedger` projection
 * writes it and the `List` query reads it. Production backs it with
 * Postgres; stories and tests with memory.
 */
export class PostIndex extends Context.Service<
  PostIndex,
  {
    /** Keeps a post just written; one the index has stays as it is. */
    readonly insert: (row: PostRow) => Effect.Effect<void>;
    /** Moves a post; an unknown post changes nothing. */
    readonly update: (postId: PostId, change: PostChange) => Effect.Effect<void>;
    /** Forgets a deleted post. */
    readonly remove: (postId: PostId) => Effect.Effect<void>;
    /** One page of a workspace's posts, newest first, of one status or all. */
    readonly page: (
      workspaceId: WorkspaceId,
      status: Option.Option<Listed>,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<PostRow>>;
  }
>()("Peal/Publishing/PostIndex") {}

const newestFirst = (a: PostRow, b: PostRow): number =>
  DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt) ||
  (a.postId < b.postId ? 1 : a.postId > b.postId ? -1 : 0);

const after = (end: PageEnd) => (row: PostRow): boolean => {
  const at = DateTime.toEpochMillis(row.createdAt);
  return at < end.createdAt || (at === end.createdAt && row.postId < end.id);
};

/** An index in memory, for stories and tests. */
export const memoryPostIndex = () => {
  const rows = new Map<string, PostRow>();
  return Layer.succeed(PostIndex, {
    insert: (row) => Effect.sync(() => void (rows.has(row.postId) ? undefined : rows.set(row.postId, row))),
    update: (postId, change) =>
      Effect.sync(() => {
        const row = rows.get(postId);
        if (row !== undefined) rows.set(postId, { ...row, ...change });
      }),
    remove: (postId) => Effect.sync(() => void rows.delete(postId)),
    page: (workspaceId, status, page) =>
      Effect.sync(() => {
        const found = [...rows.values()]
          .filter(
            (row) =>
              row.workspaceId === workspaceId &&
              Option.match(status, { onNone: () => true, onSome: (wanted) => wanted === row.status }),
          )
          .sort(newestFirst)
          .filter(Option.match(page.after, { onNone: () => () => true, onSome: after }));
        const entries = found.slice(0, page.take);
        const last = entries.at(-1);
        return { entries, cursor: found.length > page.take && last !== undefined ? cursorOf(last) : null };
      }),
  });
};

/** A fresh index in memory each time it is built. */
export const MemoryPostIndex = Layer.suspend(memoryPostIndex);
