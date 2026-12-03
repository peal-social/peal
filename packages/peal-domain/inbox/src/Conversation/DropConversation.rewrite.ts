import * as Domain from "@alchemy.run/domain";
import { Conversation } from "./Conversation.aggregate.ts";

/** Removes a conversation's history: the messages the workspace sent there and their texts. */
export class DropConversation extends Domain.Rewrite(
  "DropConversation",
  { of: Conversation, delete: true },
  {
    description:
      "Removes a conversation's history: the messages sent from Peal and when it was read.",
  },
) {}
