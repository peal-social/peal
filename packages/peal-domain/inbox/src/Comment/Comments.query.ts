import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { memberActing } from "../Acting.ts";
import { defaultPageSize, InvalidCursor, maxPageSize, parseCursor } from "../Page.ts";
import { readInbox } from "../Permissions.ts";
import { ThreadId } from "../Thread/Thread.id.ts";
import { ThreadIndex } from "../Thread/ThreadIndex.ts";
import { CommentRow, CommentStore } from "./CommentStore.ts";
import { Marking } from "./Marking.projection.ts";

/** No thread of the caller's workspace has this id. */
export class ThreadNotFound extends Domain.Rejection(
  "ThreadNotFound",
  { threadId: ThreadId },
  { httpApiStatus: 404, description: "No thread of this workspace has this id." },
) {}

/**
 * One thread's comments, newest first: who wrote each and what it says
 * (both gone once the platform no longer shows it, or Peal forgot it for
 * the platform's bound), and whether the workspace answered or archived it.
 */
export class Comments extends Domain.Query(
  "Comments",
  {
    input: {
      threadId: ThreadId,
      includeOwn: Schema.optionalKey(Schema.Boolean),
    },
    success: CommentRow,
    paged: true,
    waitsFor: [Marking],
    middleware: [Session],
    rejects: [MissingPermission, ThreadNotFound, InvalidCursor],
  },
  {
    description:
      "Lists one thread's comments, newest first: author, text, link, and whether each was answered or archived. Needs inbox:read.",
  },
) {}

export const CommentsLive = Comments.toLayer(
  Effect.gen(function* () {
    const index = yield* ThreadIndex;
    const store = yield* CommentStore;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberActing(readInbox);
      if (actor._tag !== "Member") return yield* MissingPermission.make({ permission: readInbox });
      const thread = yield* index.get(input.threadId);
      if (Option.isNone(thread) || thread.value.workspaceId !== actor.workspaceId) {
        return yield* ThreadNotFound.make({ threadId: input.threadId });
      }
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* InvalidCursor.make();
      return yield* store.page(input.threadId, {
        after,
        take: page.take,
        ...(input.includeOwn === undefined ? {} : { includeOwn: input.includeOwn }),
      });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
