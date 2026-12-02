import * as Domain from "@alchemy.run/domain";
import { FailureReason } from "./Reply.ts";
import { ReplyId } from "./Reply.id.ts";

/** A reply never went out; its outbound message, if one was claimed, is given back (`Refund`). */
export class ReplyFailed extends Domain.Event("ReplyFailed", { replyId: ReplyId, reason: FailureReason }) {}
