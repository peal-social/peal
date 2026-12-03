import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { ThreadNotFound } from "./AddComment.command.ts";
import { Thread, ThreadState, threadFold } from "./Thread.aggregate.ts";

/**
 * A thread as the workspace's members read it: what it is about, each
 * comment with who wrote it (a member, or a visitor under the name they
 * gave), and whether it is resolved. Texts are plain text: clients show
 * them as text, never as markup.
 */
export class Discussion extends Domain.View(
  "Discussion",
  {
    from: [Thread],
    key: Thread,
    middleware: [Session],
    rejects: [MissingPermission, ThreadNotFound],
    state: ThreadState,
    initial: { _tag: "Absent" },
    evolve: {
      ThreadStarted: (s, e, { at }) => threadFold.ThreadStarted(s, e, at),
      CommentAdded: (s, e, { at }) => threadFold.CommentAdded(s, e, at),
      ThreadResolved: (s, e, { at }) => threadFold.ThreadResolved(s, e, at),
      ThreadReopened: (s, e) => threadFold.ThreadReopened(s, e),
    },
  },
  {
    description:
      "A thread of comments on a post, from members and visitors, and whether it is resolved. Needs post:read.",
  },
) {}

/** A member of the thread's workspace with post:read. */
export const DiscussionLive = Discussion.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Open")
        return yield* ThreadNotFound.make({ threadId: request.key.id });
      yield* memberWith(readPosts, state.workspaceId);
    }),
  ),
);
