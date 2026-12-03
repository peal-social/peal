import * as Domain from "@alchemy.run/domain";
import { ReplyId } from "./Reply.id.ts";
import { FailureReason } from "./Reply.ts";

/** A reply never went out; its outbound message, if one was claimed, is given back (`Refund`). */
export class ReplyFailed extends Domain.Event("ReplyFailed", {
  replyId: ReplyId,
  reason: FailureReason,
}) {}
