import { Option } from "effect";
import type { CommentRow } from "peal-domain-inbox/Comment/CommentStore";
import type { Reply } from "peal-domain-inbox/Comment/Reply";

// How a thread's page lays out what the inbox lists flat, newest first:
// comments oldest first, nested one level, and where each stands.

/** Where a comment stands, as its page shows it. */
export type CommentStateName = "answered" | "archived" | "deleted" | "new";

/**
 * Where a comment stands: gone from the platform or no longer kept
 * (`deleted`), set aside as needing no answer (`archived`), answered (a
 * reply went out or may have, or the account answered on the platform),
 * or waiting (`new`).
 */
export const stateOf = (comment: CommentRow): CommentStateName => {
  if (!comment.shown || comment.expired) {
    return "deleted";
  }

  if (comment.archived) {
    return "archived";
  }

  return comment.answered ? "answered" : "new";
};

/** A comment that answers the post, with the comments under it. */
export interface CommentBranch {
  /** The comments that answer it, or one another under it, oldest first. */
  readonly answers: readonly CommentRow[];
  readonly comment: CommentRow;
}

/**
 * The comments of the pages read so far, oldest first: each page comes
 * newest first, each one after the one before it, so the whole reversed.
 * A comment two pages hold is shown once.
 */
export const oldestFirst = (
  pages: readonly (readonly CommentRow[])[]
): readonly CommentRow[] => {
  const seen = new Set<string>();

  return pages
    .flat()
    .filter(({ commentId }) => {
      const fresh = !seen.has(commentId);

      seen.add(commentId);

      return fresh;
    })
    .toReversed();
};

/**
 * The thread's comments nested one level, in the order given (oldest
 * first). A comment's `parentId` is its platform's id of the comment it
 * answers, which Peal names `<threadId>/<platform id>`. A comment goes
 * under the one it answers; one that answers an answer goes under the
 * same comment, after it. A comment whose parent the page does not hold
 * stands on its own.
 */
export const nestComments = (
  threadId: string,
  comments: readonly CommentRow[]
): readonly CommentBranch[] => {
  const byId = new Map<string, CommentRow>(
    comments.map((comment) => [comment.commentId, comment])
  );

  const parentOf = (comment: CommentRow): Option.Option<CommentRow> =>
    Option.fromNullOr(comment.parentId).pipe(
      Option.flatMapNullishOr((parentId) => byId.get(`${threadId}/${parentId}`))
    );

  // The comment a comment hangs under: none when it stands on its own, or
  // when its parents lead back to it, which no platform should say.
  const rootOf = (
    comment: CommentRow,
    seen: ReadonlySet<string>
  ): Option.Option<CommentRow> =>
    parentOf(comment).pipe(
      Option.flatMap((parent) => {
        if (seen.has(parent.commentId)) {
          return Option.none();
        }

        return Option.isNone(parentOf(parent))
          ? Option.some(parent)
          : rootOf(parent, new Set([...seen, parent.commentId]));
      })
    );

  const placed = comments.map((comment) => ({
    comment,
    root: rootOf(comment, new Set([comment.commentId])).pipe(
      Option.map(({ commentId }) => commentId),
      Option.getOrNull
    ),
  }));

  const answersTo = (commentId: string) =>
    placed.flatMap(({ comment, root }) =>
      root === commentId ? [comment] : []
    );

  return placed.flatMap(({ comment, root }) =>
    root === null ? [{ answers: answersTo(comment.commentId), comment }] : []
  );
};

/**
 * The reply on its way or in doubt among a comment's, if one is: the
 * model refuses another until it is settled.
 */
export const pendingReplyOf = (
  replies: readonly Reply[]
): "sending" | "unconfirmed" | null => {
  const blocking = replies.find(
    ({ status }) => status._tag === "Pending" || status._tag === "Unconfirmed"
  );

  if (blocking === undefined) {
    return null;
  }

  return blocking.status._tag === "Pending" ? "sending" : "unconfirmed";
};
