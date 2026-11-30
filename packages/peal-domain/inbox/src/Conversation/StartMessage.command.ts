import * as Domain from "@alchemy.run/domain";
import { Call } from "../Comment/StartReply.command.ts";
import { ConversationId } from "./Conversation.id.ts";
import { MessageId } from "./Message.id.ts";

/**
 * A run set out to call the platform with the message: recorded and
 * committed before the call leaves, so a run that finds it without an end
 * looks the message up, and never sends it again.
 */
export class MessageAttempted extends Domain.Event("MessageAttempted", { messageId: MessageId }) {}

/**
 * Ask to call the platform with a message. Sent by `MessageDelivery` just
 * before the call. Never refused: a message no longer pending, or one an
 * earlier run set out to send, records nothing and answers `Stop`.
 */
export class StartMessage extends Domain.Command(
  "StartMessage",
  {
    input: { conversationId: ConversationId, messageId: MessageId },
    events: [MessageAttempted],
    reply: { call: Call },
  },
  { description: "Records that a message is about to be sent, or answers that it must not be." },
) {}
