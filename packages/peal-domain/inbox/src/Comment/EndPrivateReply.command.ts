import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { CommentId } from "./Comment.id.ts";
import { PrivateReplyFailed } from "./PrivateReplyFailed.event.ts";
import { ReplyId } from "./Reply.id.ts";
import { Doubt, Outcome } from "./Reply.ts";

/** A private reply reached the comment's author, under the platform's message id. */
export class PrivateReplySent extends Domain.Event("PrivateReplySent", {
  replyId: ReplyId,
  platformMessageId: Schema.String,
}) {}

/** Nobody can tell whether a private reply went out: never sent again, it waits for a member. */
export class PrivateReplyUnconfirmed extends Domain.Event("PrivateReplyUnconfirmed", {
  replyId: ReplyId,
  reason: Doubt,
}) {}

/** Record how a call to send a private reply ended. Sent by `PrivateDelivery`; never refused. */
export class EndPrivateReply extends Domain.Command(
  "EndPrivateReply",
  {
    input: { commentId: CommentId, replyId: ReplyId, outcome: Outcome },
    events: [PrivateReplySent, PrivateReplyFailed, PrivateReplyUnconfirmed],
  },
  { description: "Records how a call to send a private reply ended." },
) {}
