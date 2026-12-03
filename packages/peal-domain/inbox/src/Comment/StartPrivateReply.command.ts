import * as Domain from "@alchemy.run/domain";
import { CommentId } from "./Comment.id.ts";
import { ReplyId } from "./Reply.id.ts";
import { Call } from "./StartReply.command.ts";

/** A run set out to call the platform with the private reply, committed before the call leaves. */
export class PrivateReplyAttempted extends Domain.Event("PrivateReplyAttempted", {
  replyId: ReplyId,
}) {}

/**
 * Ask to call the platform with a private reply. Sent by `PrivateDelivery`
 * just before the call. Never refused: one no longer pending, or one an
 * earlier run set out to send, records nothing and answers `Stop`.
 */
export class StartPrivateReply extends Domain.Command(
  "StartPrivateReply",
  {
    input: { commentId: CommentId, replyId: ReplyId },
    events: [PrivateReplyAttempted],
    reply: { call: Call },
  },
  {
    description:
      "Records that a private reply is about to be sent, or answers that it must not be.",
  },
) {}
