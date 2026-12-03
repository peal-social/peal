import * as Domain from "@alchemy.run/domain";
import { ConversationId } from "./Conversation.id.ts";

/** A conversation is erased with its workspace or its person: it is removed next, its session with it. */
export class ConversationErased extends Domain.Event("ConversationErased", {}) {}

/**
 * Erase a conversation, for its workspace's erasure or its person's
 * closing account. Internal: the server sends it, named after the
 * conversation. Never refused; one already gone records nothing.
 */
export class EraseConversation extends Domain.Command(
  "EraseConversation",
  {
    input: { conversationId: ConversationId },
    events: [ConversationErased],
  },
  {
    description: "Erases a conversation, its messages and the agent's transcript, for an erasure.",
  },
) {}
