import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "../Automation/Automation.id.ts";
import { DmRichPayload } from "../Automation/DmPayload.ts";
import { ConsentNeeded } from "../Conversation/ConsentNeeded.rejection.ts";
import { MessagesOff } from "../Conversation/MessagesOff.rejection.ts";
import { ThreadId } from "../Thread/Thread.id.ts";
import { CommentId } from "./Comment.id.ts";
import { CommentNotFound } from "./CommentNotFound.rejection.ts";
import { Standing } from "./Facts.context.ts";
import { Lookup } from "./Lookup.middleware.ts";
import { ReplyId } from "./Reply.id.ts";
import { ReplyEmpty } from "./ReplyEmpty.rejection.ts";
import { ReplyTooLong } from "./ReplyTooLong.rejection.ts";

/**
 * A private reply to a comment's author is written and on its way:
 * `PrivateDelivery` sends it, once. The first event of a comment's history
 * carries where the comment lives.
 */
export class PrivateReplyWritten extends Domain.Event("PrivateReplyWritten", {
  replyId: ReplyId,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  threadId: ThreadId,
  text: Schema.String,
  authorId: Schema.NullOr(UserId),
  automationId: Schema.NullOr(AutomationId).pipe(Schema.optionalKey),
  followUpReplyText: Schema.optionalKey(Schema.String),
  dmPayload: Schema.optionalKey(DmRichPayload),
}) {}

/**
 * Why a comment takes no private reply: the social account's own comment
 * (`ownComment`), one the platform no longer shows (`gone`), or one
 * written before the platform's seven days, less an hour (`tooOld`).
 */
export const PrivateReplyRefusal = Schema.Literals(["ownComment", "gone", "tooOld"]);

/** The comment takes no private reply. */
export class PrivateReplyNotPossible extends Domain.Rejection(
  "PrivateReplyNotPossible",
  { reason: PrivateReplyRefusal },
  {
    httpApiStatus: 409,
    description:
      "This comment takes no private reply: the account's own, gone, or older than seven days.",
  },
) {}

/** The comment has its private reply, sent, on its way or in doubt: one a comment, unless it failed. */
export class PrivateReplyExists extends Domain.Rejection(
  "PrivateReplyExists",
  { replyId: ReplyId },
  {
    httpApiStatus: 409,
    description: "This comment already has its private reply, or one on its way.",
  },
) {}

/** The social account cannot send a private reply now: reconnect it, or the platform takes none here. */
export class PrivateReplyUnavailable extends Domain.Rejection(
  "PrivateReplyUnavailable",
  { standing: Standing },
  {
    httpApiStatus: 409,
    description:
      "The social account cannot send a private reply now: reconnect it, or the platform takes none.",
  },
) {}

/**
 * Answer a comment's author in private, as the social account, the one time
 * Meta's platforms allow it (Instagram and Facebook Pages, within seven
 * days of the comment). It answers a comment, not a conversation: the
 * person's answer, if any, comes as a direct message. Sent once, as a
 * reply; it claims one of the workspace's outbound messages. Takes
 * `messages:send`, the social account's messages turned on, and, for an
 * application, the workspace's consent.
 */
export class ReplyPrivately extends Domain.Command(
  "ReplyPrivately",
  {
    middleware: [Session, Audited, Lookup],
    input: { commentId: CommentId, text: Schema.String },
    events: [PrivateReplyWritten],
    rejects: [
      MissingPermission,
      ConsentNeeded,
      CommentNotFound,
      PrivateReplyNotPossible,
      MessagesOff,
      PrivateReplyUnavailable,
      ReplyEmpty,
      ReplyTooLong,
      PrivateReplyExists,
    ],
    reply: { replyId: ReplyId },
  },
  {
    description:
      "Answers a comment's author in private, once, on Instagram or a Facebook Page within seven days of the comment. Needs messages:send.",
  },
) {}
