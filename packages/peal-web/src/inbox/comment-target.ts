import type { CommentRow } from "peal-domain-inbox/Comment/CommentStore";

import type { ComposerChoice } from "#inbox/composer-choice.ts";
import { stateOf } from "#inbox/thread-tree.ts";

// Whom a thread's one composer answers: a draft stays on its comment
// while the thread is read again (`#inbox/composer-choice.ts`).

/**
 * The comment the composer answers: the one the member chose (once the
 * platform deleted it, only if they wrote to it), else the oldest still
 * waiting (the comments come oldest first), else the latest still shown.
 */
export const commentTargetOf = (
  comments: readonly CommentRow[],
  choice: ComposerChoice | null
): CommentRow | undefined =>
  comments.find(
    (comment) =>
      comment.commentId === choice?.id &&
      (choice.written || stateOf(comment) !== "deleted")
  ) ??
  comments.find((comment) => stateOf(comment) === "new") ??
  comments.findLast((comment) => stateOf(comment) !== "deleted");
