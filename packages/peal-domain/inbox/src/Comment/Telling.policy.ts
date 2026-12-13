import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { Thread } from "../Thread/Thread.aggregate.ts";
import { Comment } from "./Comment.aggregate.ts";
import { ReplySent } from "./EndReply.command.ts";

/** Whenever a reply to a comment goes out, tell the workspace's endpoints, keyed by the event. */
export class ReplyTelling extends Domain.Policy(
  "ReplyTelling",
  { from: Comment, on: [ReplySent] },
  { description: "Tells the workspace's endpoints that a reply to a comment went out." },
) {}

export const ReplyTellingLive = ReplyTelling.toLayer(
  Effect.gen(function* () {
    const comments = yield* Comment;
    const threads = yield* Thread;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      const comment = yield* comments.get(source);
      if (comment._tag !== "Known") return;
      const thread = yield* threads.get(comment.threadId);
      yield* announcements.announce({
        _tag: "CommentReplied",
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: comment.workspaceId,
        occurredAt: envelope.at,
        socialAccountId: comment.socialAccountId,
        threadId: comment.threadId,
        postId: thread._tag === "Followed" ? thread.postId : null,
        commentId: source.id,
        replyId: event.replyId,
        permalink: event.permalink,
      });
    });
  }),
);
