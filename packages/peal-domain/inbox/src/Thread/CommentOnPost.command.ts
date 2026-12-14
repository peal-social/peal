import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AttachmentNotSupported } from "../Comment/AttachmentNotSupported.rejection.ts";
import { ThreadNotFound } from "../Comment/Comments.query.ts";
import { ReplyId } from "../Comment/Reply.id.ts";
import { ReplyEmpty } from "../Comment/ReplyEmpty.rejection.ts";
import { ReplyPending, ReplyUnavailable } from "../Comment/ReplyToComment.command.ts";
import { ReplyTooLong } from "../Comment/ReplyTooLong.rejection.ts";
import { ThreadId } from "./Thread.id.ts";
import { ThreadLookup } from "./ThreadLookup.middleware.ts";

/** A top-level comment under a post is written and on its way: `PostCommentDelivery` sends it once. */
export class PostCommentWritten extends Domain.Event("PostCommentWritten", {
  replyId: ReplyId,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  text: Schema.String,
  authorId: Schema.NullOr(UserId),
  attachmentUrl: Schema.optionalKey(Schema.String),
}) {}

/**
 * Post a top-level comment under a followed post, as the social account.
 * Sent once via `PostCommentDelivery`, claiming an outbound message and
 * leaving unknown outcomes `Unconfirmed` for a member to settle.
 */
export class CommentOnPost extends Domain.Command(
  "CommentOnPost",
  {
    middleware: [Session, Audited, ThreadLookup],
    input: {
      threadId: ThreadId,
      text: Schema.String,
      attachmentUrl: Schema.optionalKey(Schema.String),
    },
    events: [PostCommentWritten],
    rejects: [
      MissingPermission,
      PersonRequired,
      ThreadNotFound,
      ReplyEmpty,
      ReplyTooLong,
      ReplyPending,
      ReplyUnavailable,
      AttachmentNotSupported,
    ],
    reply: { replyId: ReplyId },
  },
  {
    description:
      "Posts a top-level comment under a post as the social account. Sent once; unknown outcomes wait for a person to confirm. Needs inbox:reply.",
  },
) {}
