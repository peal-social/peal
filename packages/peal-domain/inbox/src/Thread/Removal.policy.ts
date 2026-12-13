import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Comment } from "../Comment/Comment.aggregate.ts";
import { CommentStore } from "../Comment/CommentStore.ts";
import { DropComment } from "../Comment/DropComment.rewrite.ts";
import { ReleaseThread } from "../SocialAccount/ReleaseThread.command.ts";
import { SocialAccount } from "../SocialAccount/SocialAccount.aggregate.ts";
import { DropThread } from "./DropThread.rewrite.ts";
import { ThreadRemoved } from "./RemoveThread.command.ts";
import { Thread } from "./Thread.aggregate.ts";

/**
 * Whenever a thread's retention ends, remove it all: the comments from the
 * store, each comment's history (its replies and their texts), the
 * thread's own history, and the thread from its social account. Each rewrite id
 * names what it removes, so a redelivered event removes it once.
 */
export class Removal extends Domain.Policy(
  "Removal",
  { from: Thread, on: [ThreadRemoved] },
  { description: "Removes a thread, its comments and their replies once its retention ends." },
) {}

export const RemovalLive = Removal.toLayer(
  Effect.gen(function* () {
    const threads = yield* Thread;
    const comments = yield* Comment;
    const socialAccounts = yield* SocialAccount;
    const store = yield* CommentStore;

    return Effect.fn(function* ({ source, event }) {
      yield* store.removeThread(source.id);
      for (const commentId of event.comments) {
        yield* comments
          .rewrite(commentId, DropComment.make(), { rewriteId: `drop:${commentId}` })
          .pipe(Effect.orDie);
      }
      yield* threads
        .rewrite(source, DropThread.make(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
      yield* socialAccounts.send(
        ReleaseThread.make({ socialAccountId: event.socialAccountId, threadId: source.id }),
      );
    });
  }),
);
