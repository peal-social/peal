import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ConsentNeeded } from "../Conversation/ConsentNeeded.rejection.ts";
import { CommentId } from "./Comment.id.ts";
import { CommentNotFound } from "./CommentNotFound.rejection.ts";
import { NotUnconfirmed, ReplyNotFound } from "./ConfirmReply.command.ts";
import { Lookup } from "./Lookup.middleware.ts";
import { ReplyId } from "./Reply.id.ts";

/** A member settled a private reply in doubt: found (sent), or never sent (failed `notSent`, its message given back). */
export class PrivateReplyConfirmed extends Domain.Event("PrivateReplyConfirmed", {
  replyId: ReplyId,
  found: Schema.Boolean,
}) {}

/** Say what a member found on the platform for a private reply Peal could not confirm. */
export class ConfirmPrivateReply extends Domain.Command(
  "ConfirmPrivateReply",
  {
    middleware: [Session, Audited, Lookup],
    input: { commentId: CommentId, replyId: ReplyId, found: Schema.Boolean },
    events: [PrivateReplyConfirmed],
    rejects: [MissingPermission, ConsentNeeded, CommentNotFound, ReplyNotFound, NotUnconfirmed],
  },
  {
    description:
      "Settles a private reply whose outcome Peal could not tell: found, it counts as sent; not found, as never sent. Needs messages:send.",
  },
) {}
