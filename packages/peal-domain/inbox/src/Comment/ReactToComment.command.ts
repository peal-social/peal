import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ReactionAction } from "../Platform.ts";
import { ThreadId } from "../Thread/Thread.id.ts";
import { CommentId } from "./Comment.id.ts";
import { CommentNotFound } from "./CommentNotFound.rejection.ts";
import { Lookup } from "./Lookup.middleware.ts";
import { ReactionPending } from "./ReactionPending.rejection.ts";
import { ReactionUnavailable } from "./ReactionUnavailable.rejection.ts";
import { CommentGone } from "./ReplyToComment.command.ts";

/** A member asked the social account to like or unlike a comment. */
export class CommentReactionRequested extends Domain.Event("CommentReactionRequested", {
  action: ReactionAction,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  threadId: ThreadId,
}) {}

/**
 * Like or unlike a comment where the platform lets an app do so (Facebook,
 * Instagram via Facebook Login, X, LinkedIn, Bluesky, TikTok Business).
 * Idempotent: asking for the state already reached records nothing.
 */
export class ReactToComment extends Domain.Command(
  "ReactToComment",
  {
    middleware: [Session, Audited, Lookup],
    input: { commentId: CommentId, action: ReactionAction },
    events: [CommentReactionRequested],
    rejects: [
      MissingPermission,
      CommentNotFound,
      CommentGone,
      ReactionUnavailable,
      ReactionPending,
    ],
  },
  {
    description:
      "Likes or unlikes a comment on a supported platform (Facebook, Instagram via Facebook Login, X, LinkedIn, Bluesky, TikTok Business). Needs inbox:reply.",
  },
) {}
