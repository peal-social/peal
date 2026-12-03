import * as Domain from "@alchemy.run/domain";
import { FailureReason } from "../Comment/Reply.ts";
import { MessageId } from "./Message.id.ts";

/** A message never went out; its outbound message, if one was claimed, is given back (`MessageRefund`). */
export class MessageFailed extends Domain.Event("MessageFailed", {
  messageId: MessageId,
  reason: FailureReason,
}) {}
