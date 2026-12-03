import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberActing } from "../Acting.ts";
import { Reaction } from "../Comment/Comment.aggregate.ts";
import { ThreadNotFound } from "../Comment/Comments.query.ts";
import { Reply, type ReplyStatus, webAddress } from "../Comment/Reply.ts";
import { readInbox } from "../Permissions.ts";
import { Thread } from "./Thread.aggregate.ts";

const ThreadHandlingState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Known", {
    workspaceId: WorkspaceId,
    comments: Schema.Array(Reply),
    reaction: Schema.optionalKey(Reaction),
  }),
]);
type ThreadHandlingState = typeof ThreadHandlingState.Type;

const settle = (
  s: ThreadHandlingState,
  replyId: string,
  status: ReplyStatus,
): ThreadHandlingState =>
  s._tag === "Known"
    ? { ...s, comments: s.comments.map((c) => (c.replyId === replyId ? { ...c, status } : c)) }
    : s;

/** Top-level post comments sent by the workspace on a thread, and their delivery status. */
export class ThreadHandling extends Domain.View(
  "ThreadHandling",
  {
    from: [Thread],
    key: Thread,
    middleware: [Session],
    rejects: [MissingPermission, ThreadNotFound],
    state: ThreadHandlingState,
    initial: { _tag: "Absent" },
    evolve: {
      ThreadFollowed: (s, e) =>
        s._tag === "Known"
          ? s
          : { _tag: "Known" as const, workspaceId: e.workspaceId, comments: [] },
      PostCommentWritten: (s, e, { at }) => {
        const reply: Reply = {
          replyId: e.replyId,
          text: e.text,
          authorId: e.authorId,
          automationId: null,
          writtenAt: at,
          status: { _tag: "Pending", attemptedAt: null },
        };
        return s._tag === "Known"
          ? { ...s, comments: [...s.comments, reply] }
          : { _tag: "Known" as const, workspaceId: e.workspaceId, comments: [reply] };
      },
      PostCommentAttempted: (s, e, { at }) =>
        settle(s, e.replyId, { _tag: "Pending", attemptedAt: at }),
      PostCommentSent: (s, e, { at }) =>
        settle(s, e.replyId, {
          _tag: "Sent",
          at,
          platformReplyId: e.platformReplyId,
          permalink: webAddress(e.permalink),
        }),
      PostCommentFailed: (s, e, { at }) =>
        settle(s, e.replyId, { _tag: "Failed", at, reason: e.reason }),
      PostCommentUnconfirmed: (s, e, { at }) =>
        settle(s, e.replyId, { _tag: "Unconfirmed", at, reason: e.reason }),
      PostCommentConfirmed: (s, e, { at }) =>
        settle(
          s,
          e.replyId,
          e.found
            ? { _tag: "Sent", at, platformReplyId: null, permalink: null }
            : { _tag: "Failed", at, reason: "notSent" },
        ),
      PostReactionRequested: (s, e) =>
        s._tag === "Known"
          ? { ...s, reaction: { action: e.action, status: { _tag: "Pending" as const } } }
          : {
              _tag: "Known" as const,
              workspaceId: e.workspaceId,
              comments: [],
              reaction: { action: e.action, status: { _tag: "Pending" as const } },
            },
      PostReacted: (s, e, { at }) =>
        s._tag === "Known"
          ? { ...s, reaction: { action: e.action, status: { _tag: "Done" as const, at } } }
          : s,
      PostReactionFailed: (s, e, { at }) =>
        s._tag === "Known"
          ? {
              ...s,
              reaction: {
                action: e.action,
                status: { _tag: "Failed" as const, at, reason: e.reason },
              },
            }
          : s,
    },
  },
  {
    description:
      "Top-level post comments written on a thread and where each stands. Needs inbox:read.",
  },
) {}

export const ThreadHandlingLive = ThreadHandling.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Known")
        return yield* ThreadNotFound.make({ threadId: request.key.id });
      yield* memberActing(readInbox, state.workspaceId);
    }),
  ),
);
