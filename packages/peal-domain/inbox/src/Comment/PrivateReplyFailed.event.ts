import * as Domain from "@alchemy.run/domain";
import { FailureReason } from "./Reply.ts";
import { ReplyId } from "./Reply.id.ts";

/** A private reply never went out; its outbound message, if one was claimed, is given back (`Refund`), and another may be written. */
export class PrivateReplyFailed extends Domain.Event("PrivateReplyFailed", { replyId: ReplyId, reason: FailureReason }) {}
