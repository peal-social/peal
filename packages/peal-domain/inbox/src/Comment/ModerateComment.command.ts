import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ModerationAction } from "../Platform.ts";
import { ThreadId } from "../Thread/Thread.id.ts";
import { CommentId } from "./Comment.id.ts";
import { CommentNotFound } from "./CommentNotFound.rejection.ts";
import { Standing } from "./Facts.context.ts";
import { Lookup } from "./Lookup.middleware.ts";
import { CommentGone } from "./ReplyToComment.command.ts";

/**
 * A member asked the social account to hide, show again or delete a
 * comment: `Moderation` asks the platform. It carries where the comment
 * lives, as a comment's first event may be this one.
 */
export class ModerationRequested extends Domain.Event("ModerationRequested", {
  action: ModerationAction,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  threadId: ThreadId,
}) {}

/** The social account cannot do this on its platform now: reconnect it, or the platform does not let an app do it. */
export class ModerationUnavailable extends Domain.Rejection(
  "ModerationUnavailable",
  { standing: Standing },
  { httpApiStatus: 409, description: "The social account cannot hide or delete this comment now." },
) {}

/** Another action on the comment is on its way: one at a time. */
export class ModerationPending extends Domain.Rejection(
  "ModerationPending",
  { action: ModerationAction },
  { httpApiStatus: 409, description: "Another action on this comment is on its way." },
) {}

/**
 * Hide someone's comment under the social account's post, show it again,
 * or delete it, where the platform lets an app do it. The platform is
 * asked once the command is taken; `Handling` tells how it went. Asking
 * for the state the comment is already in records nothing.
 */
export class ModerateComment extends Domain.Command(
  "ModerateComment",
  {
    middleware: [Session, Audited, Lookup],
    input: { commentId: CommentId, action: ModerationAction },
    events: [ModerationRequested],
    rejects: [
      MissingPermission,
      PersonRequired,
      CommentNotFound,
      CommentGone,
      ModerationUnavailable,
      ModerationPending,
    ],
  },
  {
    description:
      "Hides someone's comment under the social account's post, shows it again, or deletes it, where the platform lets an app do it (Facebook Pages and Instagram hide and delete, YouTube and Bluesky hide). Needs inbox:reply.",
  },
) {}
