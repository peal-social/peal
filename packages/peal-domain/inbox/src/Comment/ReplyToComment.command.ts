import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { AttachmentNotSupported } from "./AttachmentNotSupported.rejection.ts";
import { CommentId } from "./Comment.id.ts";
import { CommentNotFound } from "./CommentNotFound.rejection.ts";
import { Standing } from "./Facts.context.ts";
import { Lookup } from "./Lookup.middleware.ts";
import { ReplyId } from "./Reply.id.ts";
import { ReplyEmpty } from "./ReplyEmpty.rejection.ts";
import { ReplyTooLong } from "./ReplyTooLong.rejection.ts";
import { ReplyWritten } from "./ReplyWritten.event.ts";

/** The platform no longer shows the comment: there is nothing to answer. */
export class CommentGone extends Domain.Rejection(
  "CommentGone",
  { commentId: CommentId },
  { httpApiStatus: 409, description: "The platform no longer shows this comment." },
) {}

/**
 * A reply to the comment is on its way or in doubt: never two at once,
 * whichever came first. Confirm the one in doubt, or wait for it.
 */
export class ReplyPending extends Domain.Rejection(
  "ReplyPending",
  { replyId: ReplyId },
  {
    httpApiStatus: 409,
    description: "A reply to this comment is on its way or waits to be confirmed.",
  },
) {}

/** The social account cannot reply on its platform now: it needs reconnecting, or this server does not reply there. */
export class ReplyUnavailable extends Domain.Rejection(
  "ReplyUnavailable",
  { standing: Standing },
  {
    httpApiStatus: 409,
    description:
      "The social account cannot reply there now: reconnect it, or the platform is not supported.",
  },
) {}

/**
 * Answer a comment in public, as the social account it was written to. The reply
 * is sent once: written now, then sent by `Delivery`, and a reply whose
 * outcome is unknown is looked up, never sent again. Each claims one of the
 * workspace's outbound messages, given back if it never goes out.
 */
export class ReplyToComment extends Domain.Command(
  "ReplyToComment",
  {
    middleware: [Session, Audited, Lookup],
    input: {
      commentId: CommentId,
      text: Schema.String,
      attachmentUrl: Schema.optionalKey(Schema.String),
    },
    events: [ReplyWritten],
    rejects: [
      MissingPermission,
      PersonRequired,
      CommentNotFound,
      CommentGone,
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
      "Answers a comment in public, as the social account it was written to. The reply is sent once; one whose outcome is unknown waits for a person to confirm it. Needs inbox:reply.",
  },
) {}
