import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { readPosts } from "../Permissions.ts";
import { ThreadStarted } from "./AddComment.command.ts";
import { Thread } from "./Thread.aggregate.ts";
import { ThreadId } from "./Thread.id.ts";

/**
 * A post's review threads as its workspace's members list them, oldest
 * first, by id: each one's comments and whether it is resolved are its
 * `Discussion`. A post with no thread reads as none.
 */
export class ReviewThreads extends Domain.View(
  "ReviewThreads",
  {
    from: [Thread],
    key: PostId,
    keyOf: { ThreadStarted: ({ event }) => event.postId },
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({
      workspaceId: Schema.NullOr(WorkspaceId),
      threads: Schema.Array(ThreadId),
    }),
    initial: { workspaceId: null, threads: [] },
    evolve: {
      ThreadStarted: (v, e: ThreadStarted, { source }) => ({
        workspaceId: e.workspaceId,
        threads: [...v.threads, source.id],
      }),
    },
  },
  {
    description:
      "A post's review threads, oldest first, by id; each thread's comments are its Discussion. Needs post:read.",
  },
) {}

/** A member with post:read, of the post's workspace once it has a thread. */
export const ReviewThreadsLive = ReviewThreads.toLayer(
  Effect.succeed(
    Effect.fn(function* (_request, state) {
      yield* state === null || state.workspaceId === null
        ? memberWith(readPosts)
        : memberWith(readPosts, state.workspaceId);
    }),
  ),
);
