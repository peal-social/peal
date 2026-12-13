import * as Effect from "effect/Effect";
import type { PostId } from "peal-domain-shared/Post.id";
import type { Written } from "../Post/PostState.ts";
import {
  type Anchor,
  CommentAdded,
  CommentRejected,
  ThreadNotFound,
  ThreadStarted,
} from "./AddComment.command.ts";
import { commentText, quotedText } from "./PlainText.ts";
import type { Reviewer } from "./Reviewer.ts";
import type { ThreadState } from "./Thread.aggregate.ts";
import type { ThreadId } from "./Thread.id.ts";

/**
 * The comment a reviewer writes in a thread of the post, as plain text:
 * the thread's first, about the whole post or a social account it goes to and
 * some of its words, or an answer in the thread, which is about nothing
 * else. What anyone types is kept without control characters.
 */
export const writing = Effect.fn(function* (
  thread: ThreadState,
  threadId: ThreadId,
  postId: PostId,
  post: Written,
  anchor: Anchor | null,
  typed: string,
  author: Reviewer,
) {
  const text = commentText(typed);
  if (text === undefined) return yield* CommentRejected.make({ problem: "text" });
  if (thread._tag === "Open") {
    if (thread.postId !== postId) return yield* ThreadNotFound.make({ threadId });
    if (anchor !== null) return yield* CommentRejected.make({ problem: "anchor" });
    return CommentAdded.make({ author, text });
  }
  if (anchor === null)
    return ThreadStarted.make({
      workspaceId: post.workspaceId,
      postId,
      anchor: null,
      author,
      text,
    });
  if (!post.targets.some((target) => target.socialAccountId === anchor.socialAccountId)) {
    return yield* CommentRejected.make({ problem: "anchor" });
  }
  if (anchor.selection === null) {
    return ThreadStarted.make({ workspaceId: post.workspaceId, postId, anchor, author, text });
  }
  const quote = quotedText(anchor.selection.quote);
  if (quote === undefined) return yield* CommentRejected.make({ problem: "quote" });

  return ThreadStarted.make({
    workspaceId: post.workspaceId,
    postId,
    anchor: {
      socialAccountId: anchor.socialAccountId,
      selection: { quote, start: anchor.selection.start },
    },
    author,
    text,
  });
});
