import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Announcements } from "../Announcements.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { CommentAdded } from "./AddComment.command.ts";
import { Thread } from "./Thread.aggregate.ts";

/**
 * Whenever someone comments in a post's review, tell its author and those
 * who follow it, keyed by the event: by kind only, never the comment's
 * text nor a visitor's name.
 */
export class ReviewTelling extends Domain.Policy(
  "ReviewTelling",
  { from: Thread, on: [CommentAdded] },
  { description: "Tells a post's author that someone commented in its review." },
) {}

export const ReviewTellingLive = ReviewTelling.toLayer(
  Effect.gen(function* () {
    const threads = yield* Thread;
    const posts = yield* Post;
    const announcements = yield* Announcements;

    return Effect.fn(function* ({ source, event, envelope }) {
      const thread = yield* threads.get(source);
      if (thread._tag === "Absent") return;
      const post = yield* posts.get(thread.postId);
      yield* announcements.announce({
        eventId: `${envelope.stream}:${envelope.seq}`,
        workspaceId: thread.workspaceId,
        occurredAt: envelope.at,
        _tag: "Commented",
        postId: thread.postId,
        by: event.author._tag === "Member" ? "member" : "visitor",
        commenter: event.author._tag === "Member" ? event.author.userId : null,
        authorId: post._tag === "Created" ? post.authorId : null,
      });
    });
  }),
);
