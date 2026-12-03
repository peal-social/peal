import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ThreadNotFound } from "../Comment/Comments.query.ts";
import { NotUnconfirmed, ReplyNotFound } from "../Comment/ConfirmReply.command.ts";
import { ReplyId } from "../Comment/Reply.id.ts";
import { ThreadId } from "./Thread.id.ts";

/** A member settled a top-level post comment in doubt. */
export class PostCommentConfirmed extends Domain.Event("PostCommentConfirmed", {
  replyId: ReplyId,
  found: Schema.Boolean,
}) {}

/** Say what a member found on the platform for a top-level comment Peal could not confirm. */
export class ConfirmPostComment extends Domain.Command(
  "ConfirmPostComment",
  {
    middleware: [Session, Audited],
    input: { threadId: ThreadId, replyId: ReplyId, found: Schema.Boolean },
    events: [PostCommentConfirmed],
    rejects: [MissingPermission, ThreadNotFound, ReplyNotFound, NotUnconfirmed],
  },
  {
    description:
      "Settles a top-level post comment whose outcome Peal could not confirm. Needs inbox:reply.",
  },
) {}
