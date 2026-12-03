import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { CommentId } from "./Comment.id.ts";
import { CommentNotFound } from "./CommentNotFound.rejection.ts";
import { ReplyId } from "./Reply.id.ts";

/**
 * A member looked on the platform for a reply in doubt: it is there
 * (`found`, now sent), or it never went out (failed `notSent`, its outbound
 * message given back). Final: no run acts on the reply after.
 */
export class ReplyConfirmed extends Domain.Event("ReplyConfirmed", {
  replyId: ReplyId,
  found: Schema.Boolean,
}) {}

/** The comment has no reply with this id. */
export class ReplyNotFound extends Domain.Rejection(
  "ReplyNotFound",
  { replyId: ReplyId },
  { httpApiStatus: 404, description: "This comment has no reply with this id." },
) {}

/** Only a reply in doubt is confirmed: this one is pending, sent or failed. */
export class NotUnconfirmed extends Domain.Rejection(
  "NotUnconfirmed",
  { status: Schema.String },
  { httpApiStatus: 409, description: "Only a reply in doubt can be confirmed." },
) {}

/** Say what a member found on the platform for a reply Peal could not confirm. */
export class ConfirmReply extends Domain.Command(
  "ConfirmReply",
  {
    middleware: [Session, Audited],
    input: { commentId: CommentId, replyId: ReplyId, found: Schema.Boolean },
    events: [ReplyConfirmed],
    rejects: [MissingPermission, CommentNotFound, ReplyNotFound, NotUnconfirmed],
  },
  {
    description:
      "Settles a reply whose outcome Peal could not tell: found on the platform, it counts as sent; not found, as never sent. Needs inbox:reply.",
  },
) {}
