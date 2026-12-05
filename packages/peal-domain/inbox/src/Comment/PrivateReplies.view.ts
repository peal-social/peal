import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memberActing } from "../Acting.ts";
import { ConsentNeeded } from "../Conversation/ConsentNeeded.rejection.ts";
import { readMessages } from "../Permissions.ts";
import { Comment } from "./Comment.aggregate.ts";
import { CommentNotFound } from "./CommentNotFound.rejection.ts";
import { Reply } from "./Reply.ts";

const settle = (
  s: PrivateRepliesState,
  replyId: string,
  status: Reply["status"],
): PrivateRepliesState =>
  s._tag === "Known"
    ? { ...s, replies: s.replies.map((r) => (r.replyId === replyId ? { ...r, status } : r)) }
    : s;

const PrivateRepliesState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Known", { workspaceId: WorkspaceId, replies: Schema.Array(Reply) }),
]);
type PrivateRepliesState = typeof PrivateRepliesState.Type;

/**
 * The private replies sent to a comment's author, each with where it
 * stands, for those who may read messages only: what was said in private
 * is never in `Handling`, which everyone reading comments sees.
 */
export class PrivateReplies extends Domain.View(
  "PrivateReplies",
  {
    from: [Comment],
    key: Comment,
    middleware: [Session],
    rejects: [MissingPermission, ConsentNeeded, CommentNotFound],
    state: PrivateRepliesState,
    initial: { _tag: "Absent" },
    evolve: {
      PrivateReplyWritten: (s, e, { at }) => {
        const reply: Reply = {
          replyId: e.replyId,
          text: e.text,
          authorId: e.authorId,
          automationId: e.automationId ?? null,
          ...(e.followUpReplyText === undefined ? {} : { followUpReplyText: e.followUpReplyText }),
          writtenAt: at,
          status: { _tag: "Pending", attemptedAt: null },
        };
        return s._tag === "Known"
          ? { ...s, replies: [...s.replies, reply] }
          : { _tag: "Known" as const, workspaceId: e.workspaceId, replies: [reply] };
      },
      PrivateReplyAttempted: (s, e, { at }) =>
        settle(s, e.replyId, { _tag: "Pending", attemptedAt: at }),
      PrivateReplySent: (s, e, { at }) =>
        settle(s, e.replyId, {
          _tag: "Sent",
          at,
          platformReplyId: e.platformMessageId,
          permalink: null,
        }),
      PrivateReplyFailed: (s, e, { at }) =>
        settle(s, e.replyId, { _tag: "Failed", at, reason: e.reason }),
      PrivateReplyUnconfirmed: (s, e, { at }) =>
        settle(s, e.replyId, { _tag: "Unconfirmed", at, reason: e.reason }),
      PrivateReplyConfirmed: (s, e, { at }) =>
        settle(
          s,
          e.replyId,
          e.found
            ? { _tag: "Sent", at, platformReplyId: null, permalink: null }
            : { _tag: "Failed", at, reason: "notSent" },
        ),
    },
  },
  {
    description:
      "The private replies sent to a comment's author, each pending, sent, failed or in doubt. Needs messages:read.",
  },
) {}

/** A member of the comment's workspace with messages:read; an application is refused, as a view cannot read consents. */
export const PrivateRepliesLive = PrivateReplies.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Known") {
        yield* memberActing(readMessages);
        return yield* CommentNotFound.make({ commentId: request.key.id });
      }
      const actor = yield* memberActing(readMessages, state.workspaceId);
      if (actor._tag === "Member" && actor.via?._tag === "OAuth")
        return yield* ConsentNeeded.make({ clientId: actor.via.clientId });
    }),
  ),
);
