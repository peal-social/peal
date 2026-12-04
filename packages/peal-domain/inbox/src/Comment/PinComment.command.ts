import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PinAction } from "../Platform.ts";
import { ThreadId } from "../Thread/Thread.id.ts";
import { CommentId } from "./Comment.id.ts";
import { CommentNotFound } from "./CommentNotFound.rejection.ts";
import { Lookup } from "./Lookup.middleware.ts";
import { PinPending } from "./PinPending.rejection.ts";
import { PinUnavailable } from "./PinUnavailable.rejection.ts";
import { CommentGone } from "./ReplyToComment.command.ts";

/** A member asked the platform to pin or unpin a comment. */
export class CommentPinRequested extends Domain.Event("CommentPinRequested", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  threadId: ThreadId,
  action: PinAction,
}) {}

/**
 * Pins or unpins a comment under a post on platforms that support pinning
 * (TikTok Business). Asking for the state the comment is already in is an
 * idempotent no-op.
 */
export class PinComment extends Domain.Command(
  "PinComment",
  {
    middleware: [Session, Audited, Lookup],
    input: { commentId: CommentId, action: PinAction },
    events: [CommentPinRequested],
    rejects: [MissingPermission, CommentNotFound, CommentGone, PinUnavailable, PinPending],
  },
  {
    description:
      "Pins or unpins a comment on platforms that support pinning (TikTok Business). Needs inbox:reply.",
  },
) {}
