import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ThreadId } from "../Thread/Thread.id.ts";
import { CommentId } from "./Comment.id.ts";

/**
 * Who wrote a comment, as the platform shows them publicly: their id there,
 * their handle, the name they display. Nothing else is read or kept.
 */
export const Author = Schema.Struct({
  platformId: Schema.String,
  handle: Schema.String,
  displayName: Schema.NullOr(Schema.String),
});
export type Author = typeof Author.Type;

/**
 * A comment as its platform gave it: a fact the collector read, never a
 * decision of Peal's, so it is kept here and not in the event log. `text`
 * is empty and `author` null once the platform no longer shows it
 * (`shown: false`) or Peal forgot it for the platform's bound
 * (`expiredAt`). `authorKey` is a keyed digest of the author's id on the
 * platform, stable per social account, which the model may compare and keep (one
 * person answered once by an automation) without holding who they are.
 */
export const CommentFact = Schema.Struct({
  commentId: CommentId,
  threadId: ThreadId,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  platformCommentId: Schema.String,
  /** The comment it answers on the platform; null when it answers the post. */
  parentId: Schema.NullOr(Schema.String),
  author: Schema.NullOr(Author),
  authorKey: Schema.NullOr(Schema.String),
  /** Whether the social account itself wrote it: never kept as a comment, it marks the one it answers. */
  fromSocialAccount: Schema.Boolean,
  text: Schema.String,
  permalink: Schema.NullOr(Schema.String),
  writtenAt: Schema.DateTimeUtc,
  receivedAt: Schema.DateTimeUtc,
  shown: Schema.Boolean,
  expiredAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type CommentFact = typeof CommentFact.Type;

/** One read of one thread, as the collector writes it. */
export interface Read {
  readonly threadId: ThreadId;
  readonly at: DateTime.Utc;
  /** Whether the answer came whole and the platform gave all it has. */
  readonly complete: boolean;
  /** Every comment the read saw, cleaned (no NUL, no lone surrogate, bounded text, name, handle and id). */
  readonly comments: ReadonlyArray<Omit<CommentFact, "shown" | "expiredAt" | "receivedAt">>;
}

/**
 * The comments as the platforms gave them, outside the model. The server's
 * comments sweep writes it through the social accounts' gate; the `Lookup`
 * middleware, the `Answering` policy and the inbox's queries read it.
 * Production keeps it in Postgres; stories in memory.
 *
 * Its contract, which every implementation keeps:
 *
 * - **Only a complete read deletes.** `write` adds and refreshes what a read
 *   saw. A comment of the thread it did not see is taken for gone only when
 *   the read was complete: then its text and author are erased
 *   (`shown: false`), never before. An incomplete read changes nothing it
 *   did not see.
 * - **Gone means forgotten.** A comment the platform no longer shows keeps
 *   neither its text nor its author, only that there was one.
 * - **Retention differs by platform.** `expire` forgets the text and
 *   authors of a thread's comments that no complete read reached since the
 *   bound (YouTube's 29 days, LinkedIn's day), marking them `expiredAt`; a
 *   later complete read writes them back. `forgetSocialAccount` does it at once
 *   for a social account that left, on the platforms that bound keeping, and
 *   leaves the others to their thread's retention. `removeThread` and
 *   `removeWorkspace` delete everything they name.
 * - **A read the model did not keep is taken back.** When `RecordRead`
 *   answers `kept: false` (the thread ended meanwhile), `retract` deletes
 *   the comments that read added, and restores nothing else.
 * - **Nothing here reaches a log, a trace, an event or a payload.** Callers
 *   pass ids out of it, never text or authors.
 */
export class CommentStore extends Context.Service<
  CommentStore,
  {
    readonly write: (read: Read) => Effect.Effect<void>;
    readonly retract: (threadId: ThreadId, at: DateTime.Utc) => Effect.Effect<void>;
    readonly facts: (commentIds: ReadonlyArray<CommentId>) => Effect.Effect<ReadonlyArray<CommentFact>>;
    readonly expire: (threadId: ThreadId, at: DateTime.Utc) => Effect.Effect<void>;
    readonly forgetSocialAccount: (socialAccountId: SocialAccountId, boundsKeeping: boolean) => Effect.Effect<void>;
    readonly removeThread: (threadId: ThreadId) => Effect.Effect<void>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Inbox/CommentStore") {}

const forgotten = (fact: CommentFact, expiredAt: DateTime.Utc | null): CommentFact => ({
  ...fact,
  text: "",
  author: null,
  shown: expiredAt !== null,
  expiredAt,
});

/** A store in memory, for stories and the local entry. Returns the layer and its rows, to look at. */
export const memoryCommentStore = () => {
  const rows = new Map<string, CommentFact>();
  const layer = Layer.succeed(CommentStore, {
    write: (read) =>
      Effect.sync(() => {
        const seen = new Set<string>();
        for (const comment of read.comments) {
          seen.add(comment.commentId);
          const before = rows.get(comment.commentId);
          rows.set(comment.commentId, {
            ...comment,
            receivedAt: before?.receivedAt ?? read.at,
            shown: true,
            expiredAt: null,
          });
        }
        if (!read.complete) return;
        for (const [id, row] of rows) {
          if (row.threadId === read.threadId && !seen.has(id) && row.shown) rows.set(id, forgotten(row, null));
        }
      }),
    retract: (threadId, at) =>
      Effect.sync(() => {
        for (const [id, row] of rows) {
          if (row.threadId === threadId && DateTime.toEpochMillis(row.receivedAt) === DateTime.toEpochMillis(at)) {
            rows.delete(id);
          }
        }
      }),
    facts: (ids) =>
      Effect.sync(() => ids.flatMap((id) => {
        const row = rows.get(id);
        return row === undefined ? [] : [row];
      })),
    expire: (threadId, at) =>
      Effect.sync(() => {
        for (const [id, row] of rows) {
          if (row.threadId === threadId && row.shown && row.expiredAt === null) rows.set(id, forgotten(row, at));
        }
      }),
    forgetSocialAccount: (socialAccountId, boundsKeeping) =>
      Effect.sync(() => {
        if (!boundsKeeping) return;
        for (const [id, row] of rows) if (row.socialAccountId === socialAccountId && row.shown) rows.set(id, forgotten(row, null));
      }),
    removeThread: (threadId) =>
      Effect.sync(() => {
        for (const [id, row] of rows) if (row.threadId === threadId) rows.delete(id);
      }),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        for (const [id, row] of rows) if (row.workspaceId === workspaceId) rows.delete(id);
      }),
  });
  return { layer, rows };
};
