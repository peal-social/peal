import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { found, Post } from "../Post/Post.aggregate.ts";
import { AddComment } from "./AddComment.command.ts";
import { commenter } from "./Commenter.ts";
import { PostNotReviewable } from "./MakeLink.command.ts";
import { reviewable } from "./Reviewable.ts";
import { commentsIn, Thread } from "./Thread.aggregate.ts";
import { writing } from "./Writing.ts";

/**
 * A member's comment, as one decision across the thread and its post: the
 * post is the member's workspace's and may still be reviewed, and the
 * thread is the post's.
 */
export class Commenting extends Domain.Decision(AddComment, {
  reads: { thread: Thread, post: Post },
  keyOf: (cmd) => ({ thread: cmd.threadId, post: cmd.postId }),
  decide: Effect.fn(function* ({ thread, post }, cmd) {
    const written = found(post.state, cmd.postId);
    if (written._tag !== "Created") return yield* written;
    const actor = yield* commenter(written.workspaceId);
    if (!reviewable(written))
      return yield* PostNotReviewable.make({ postId: cmd.postId, status: written.status._tag });
    const event = yield* writing(
      thread.state,
      cmd.threadId,
      cmd.postId,
      written,
      cmd.anchor,
      cmd.text,
      {
        _tag: "Member",
        userId: actor.userId,
      },
    );

    return [thread.record(event)];
  }),
  reply: ({ thread }) => ({ comments: commentsIn(thread) }),
}) {}
