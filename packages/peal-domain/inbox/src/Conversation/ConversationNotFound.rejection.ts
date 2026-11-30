import * as Domain from "@alchemy.run/domain";
import { ConversationId } from "./Conversation.id.ts";

/** No conversation of the caller's workspace has this id. */
export class ConversationNotFound extends Domain.Rejection(
  "ConversationNotFound",
  { conversationId: ConversationId },
  { httpApiStatus: 404, description: "No conversation of this workspace has this id." },
) {}
