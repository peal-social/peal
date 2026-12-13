import * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Anchor, CommentAdded, ThreadNotFound, ThreadStarted } from "./AddComment.command.ts";
import { commenter } from "./Commenter.ts";
import { ResolveThread, ThreadReopened, ThreadResolved } from "./ResolveThread.command.ts";
import { Reviewer } from "./Reviewer.ts";
import { ThreadId } from "./Thread.id.ts";

export const Comment = Schema.Struct({
  author: Reviewer,
  text: Schema.String,
  at: Schema.DateTimeUtc,
});

export const ThreadState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Open", {
    workspaceId: WorkspaceId,
    postId: PostId,
    anchor: Schema.NullOr(Anchor),
    comments: Schema.Array(Comment),
    resolution: Schema.NullOr(Schema.Struct({ by: Reviewer, at: Schema.DateTimeUtc })),
  }),
]);
export type ThreadState = typeof ThreadState.Type;

// Folding a thread's events. The aggregate and its view share these.
export const threadFold = {
  ThreadStarted: (_: ThreadState, e: ThreadStarted, at: DateTime.Utc): ThreadState => ({
    _tag: "Open",
    workspaceId: e.workspaceId,
    postId: e.postId,
    anchor: e.anchor,
    comments: [{ author: e.author, text: e.text, at }],
    resolution: null,
  }),
  CommentAdded: (s: ThreadState, e: CommentAdded, at: DateTime.Utc): ThreadState =>
    s._tag === "Open"
      ? { ...s, comments: [...s.comments, { author: e.author, text: e.text, at }] }
      : s,
  ThreadResolved: (s: ThreadState, e: ThreadResolved, at: DateTime.Utc): ThreadState =>
    s._tag === "Open" ? { ...s, resolution: { by: e.by, at } } : s,
  ThreadReopened: (s: ThreadState, _: ThreadReopened): ThreadState =>
    s._tag === "Open" ? { ...s, resolution: null } : s,
};

/**
 * A thread of comments on a post: the comment that started it, about the
 * whole post or some of its words on one social account, and the answers to it,
 * written by members or by visitors through a link. Only the thread as a
 * whole is resolved, and reopened.
 */
export class Thread extends Domain.Aggregate(
  "Thread",
  {
    id: ThreadId,
    state: ThreadState,
    initial: { _tag: "Absent" },
    events: [ThreadStarted, CommentAdded],
    commands: [ResolveThread],
    keyOf: (command) => command.threadId,
    decide: {
      ResolveThread: Effect.fn(function* (s, cmd) {
        if (s._tag !== "Open") return yield* ThreadNotFound.make({ threadId: cmd.threadId });
        const actor = yield* commenter(s.workspaceId);

        const by = { _tag: "Member" as const, userId: actor.userId };
        if (cmd.resolved) return s.resolution === null ? [ThreadResolved.make({ by })] : [];
        return s.resolution === null ? [] : [ThreadReopened.make({ by })];
      }),
    },
    evolve: {
      ThreadStarted: (s, e, { at }) => threadFold.ThreadStarted(s, e, at),
      CommentAdded: (s, e, { at }) => threadFold.CommentAdded(s, e, at),
      ThreadResolved: (s, e, { at }) => threadFold.ThreadResolved(s, e, at),
      ThreadReopened: (s, e) => threadFold.ThreadReopened(s, e),
    },
    reply: {
      ResolveThread: (s) => ({ resolved: s._tag === "Open" && s.resolution !== null }),
    },
  },
  { description: "A thread of comments on a post, from members and visitors, resolved or open." },
) {}

/** How many comments a thread holds, as a decision's reply says it. */
export const commentsIn = (s: ThreadState | ReadonlyArray<ThreadState>): number => {
  const thread = "_tag" in s ? s : s[0];
  return thread?._tag === "Open" ? thread.comments.length : 0;
};
