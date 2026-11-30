import * as Domain from "@alchemy.run/domain";
import { Conversation } from "./Conversation.aggregate.ts";

/** Removes a conversation deleted or past its retention: its messages, its approvals, and the views' copies. */
export class DropConversation extends Domain.Rewrite(
  "DropConversation",
  { of: Conversation, delete: true },
  { description: "Removes a conversation once deleted or past its retention." },
) {}
