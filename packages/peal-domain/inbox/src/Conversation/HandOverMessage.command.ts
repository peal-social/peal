import * as Domain from "@alchemy.run/domain";
import { ConversationId } from "./Conversation.id.ts";
import { MessageFailed } from "./MessageFailed.event.ts";
import { MessageId } from "./Message.id.ts";

/**
 * A message's hour is up. Scheduled by `MessageDispatch` when it is
 * written (command id `handover:<messageId>`). Never refused: one whose
 * call never started fails `stranded`, and is never sent later; one whose
 * call started is left to its run.
 */
export class HandOverMessage extends Domain.Command(
  "HandOverMessage",
  { input: { conversationId: ConversationId, messageId: MessageId }, events: [MessageFailed] },
  { description: "Fails a message whose call never started within the hour." },
) {}
