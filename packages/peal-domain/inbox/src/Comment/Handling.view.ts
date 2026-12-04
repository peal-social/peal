import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { memberActing } from "../Acting.ts";
import { readInbox } from "../Permissions.ts";
import { Comment, CommentState, fold } from "./Comment.aggregate.ts";
import { CommentNotFound } from "./CommentNotFound.rejection.ts";

/**
 * How the workspace dealt with one comment: archived or not, each reply
 * with where it stands (pending, sent with its address, failed and why, or
 * in doubt), and the last hide, show again or delete asked of the platform. What the comment says is read from the inbox's lists, not here.
 */
export class Handling extends Domain.View(
  "Handling",
  {
    from: [Comment],
    key: Comment,
    middleware: [Session],
    rejects: [MissingPermission, CommentNotFound],
    state: CommentState,
    initial: { _tag: "Absent" },
    evolve: {
      ReplyWritten: (s, e, { at }) => fold.ReplyWritten(s, e, at),
      ReplyAttempted: (s, e, { at }) => fold.ReplyAttempted(s, e, at),
      ReplySent: (s, e, { at }) => fold.ReplySent(s, e, at),
      ReplyFailed: (s, e, { at }) => fold.ReplyFailed(s, e, at),
      ReplyUnconfirmed: (s, e, { at }) => fold.ReplyUnconfirmed(s, e, at),
      ReplyConfirmed: (s, e, { at }) => fold.ReplyConfirmed(s, e, at),
      CommentArchived: (s, e) => fold.CommentArchived(s, e),
      CommentOpened: (s) => fold.CommentOpened(s),
      ModerationRequested: (s, e) => fold.ModerationRequested(s, e),
      CommentModerated: (s, e, { at }) => fold.CommentModerated(s, e, at),
      ModerationFailed: (s, e, { at }) => fold.ModerationFailed(s, e, at),
      CommentReactionRequested: (s, e) => fold.CommentReactionRequested(s, e),
      CommentReacted: (s, e, { at }) => fold.CommentReacted(s, e, at),
      CommentReactionFailed: (s, e, { at }) => fold.CommentReactionFailed(s, e, at),
      CommentPinRequested: (s, e) => fold.CommentPinRequested(s, e),
      CommentPinned: (s, e, { at }) => fold.CommentPinned(s, e, at),
      CommentPinFailed: (s, e, { at }) => fold.CommentPinFailed(s, e, at),
    },
  },
  {
    description:
      "How the workspace dealt with a comment: archived or not, and each reply sent to it, pending, sent, failed or in doubt. Needs inbox:read.",
  },
) {}

/** A member of the comment's workspace with inbox:read; a comment nobody acted on reads as not found. */
export const HandlingLive = Handling.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, state) {
      if (state === null || state._tag !== "Known")
        return yield* CommentNotFound.make({ commentId: request.key.id });
      yield* memberActing(readInbox, state.workspaceId);
    }),
  ),
);
