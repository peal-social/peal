import * as Domain from "@alchemy.run/domain";
import { ReplyId } from "./Reply.id.ts";
import { FailureReason } from "./Reply.ts";

/** A private reply never went out; its outbound message, if one was claimed, is given back (`Refund`), and another may be written. */
export class PrivateReplyFailed extends Domain.Event("PrivateReplyFailed", {
  replyId: ReplyId,
  reason: FailureReason,
}) {}
