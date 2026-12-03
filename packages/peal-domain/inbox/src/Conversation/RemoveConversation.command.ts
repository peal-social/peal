import * as Domain from "@alchemy.run/domain";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ConversationId } from "./Conversation.id.ts";

/** A conversation's 30 days passed since anything happened in it: its history goes (`ConversationRemoval`). */
export class ConversationRemoved extends Domain.Event("ConversationRemoved", {
  socialAccountId: SocialAccountId,
}) {}

/**
 * A conversation's retention is due. Scheduled by `ConversationRetention`
 * 30 days after its latest event. Never refused: one with a message still
 * on its way, or something newer, records nothing.
 */
export class RemoveConversation extends Domain.Command(
  "RemoveConversation",
  { input: { conversationId: ConversationId }, events: [ConversationRemoved] },
  {
    description: "Removes what the workspace did in a conversation, 30 days after the last of it.",
  },
) {}
