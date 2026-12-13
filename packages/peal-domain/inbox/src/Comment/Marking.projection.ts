import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { CommentArchived } from "./ArchiveComment.command.ts";
import { answered, Comment } from "./Comment.aggregate.ts";
import { CommentStore } from "./CommentStore.ts";
import { ReplyConfirmed } from "./ConfirmReply.command.ts";
import { ReplySent, ReplyUnconfirmed } from "./EndReply.command.ts";
import { CommentOpened } from "./OpenComment.command.ts";
import { ReplyFailed } from "./ReplyFailed.event.ts";
import { ReplyWritten } from "./ReplyWritten.event.ts";

/**
 * How the workspace dealt with each comment (answered, archived), beside
 * the comment in the store, so a thread's list counts what waits. Each
 * write is the comment's whole mark as its latest state says, so a replay
 * converges.
 */
export class Marking extends Domain.Projection(
  "Marking",
  {
    from: [Comment],
    key: Comment,
    on: [
      ReplyWritten,
      ReplySent,
      ReplyFailed,
      ReplyUnconfirmed,
      ReplyConfirmed,
      CommentArchived,
      CommentOpened,
    ],
  },
  { description: "Whether each comment is answered or archived, for the threads' lists." },
) {}

export const MarkingLive = Marking.toLayer(
  Effect.gen(function* () {
    const store = yield* CommentStore;
    const comments = yield* Comment;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key } of batch) {
          const s = yield* comments.get(key);
          if (s._tag !== "Known") continue;
          yield* store.mark(key.id, { answered: answered(s), archived: s.archived });
        }
      }),
      rewrite: Effect.fn(function* () {}),
    };
  }),
);
