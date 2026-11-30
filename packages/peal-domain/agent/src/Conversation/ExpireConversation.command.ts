import * as Domain from "@alchemy.run/domain";
import { ConversationId } from "./Conversation.id.ts";

/** A conversation is past its retention: it is removed next. */
export class ConversationExpired extends Domain.Event("ConversationExpired", {}) {}

/**
 * The deadline of a conversation: a day after it started while nobody
 * wrote in it, then 90 days after its last message, armed again by each.
 * Never refused; a conversation written in since, or ended, records nothing.
 */
export class ExpireConversation extends Domain.Command(
  "ExpireConversation",
  {
    input: { conversationId: ConversationId },
    events: [ConversationExpired],
  },
  { description: "Marks a conversation as past its retention, so it is removed." },
) {}
