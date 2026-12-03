import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Doubt, Outcome } from "../Comment/Reply.ts";
import { ConversationId } from "./Conversation.id.ts";
import { MessageId } from "./Message.id.ts";
import { MessageFailed } from "./MessageFailed.event.ts";

/** A message is on the platform, under its id there. */
export class MessageSent extends Domain.Event("MessageSent", {
  messageId: MessageId,
  platformMessageId: Schema.String,
}) {}

/** Nobody can tell whether a message went out: never sent again, it waits for a member to confirm it. */
export class MessageUnconfirmed extends Domain.Event("MessageUnconfirmed", {
  messageId: MessageId,
  reason: Doubt,
}) {}

/**
 * Record how a call to send a message ended. Sent by `MessageDelivery`;
 * never refused, and a message no longer pending records nothing.
 */
export class EndMessage extends Domain.Command(
  "EndMessage",
  {
    input: { conversationId: ConversationId, messageId: MessageId, outcome: Outcome },
    events: [MessageSent, MessageFailed, MessageUnconfirmed],
  },
  { description: "Records how a call to send a message ended." },
) {}
