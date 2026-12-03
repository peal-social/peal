import * as Domain from "@alchemy.run/domain";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ConversationId } from "../Conversation/Conversation.id.ts";

/** The workspace acted in a conversation of the social account: its departure or erasure reaches it. */
export class ConversationListed extends Domain.Event("ConversationListed", {
  conversationId: ConversationId,
}) {}

/** A removed conversation is no longer the social account's. */
export class ConversationReleased extends Domain.Event("ConversationReleased", {
  conversationId: ConversationId,
}) {}

/** Remember a conversation the workspace acted in. Sent by `Enlisting`; never refused, and once a conversation. */
export class ListConversation extends Domain.Command(
  "ListConversation",
  {
    input: { socialAccountId: SocialAccountId, conversationId: ConversationId },
    events: [ConversationListed],
  },
  { description: "Remembers a conversation the workspace acted in, so erasing reaches it." },
) {}

/** Let go of a removed conversation. Sent by `ConversationRemoval`; never refused. */
export class ReleaseConversation extends Domain.Command(
  "ReleaseConversation",
  {
    input: { socialAccountId: SocialAccountId, conversationId: ConversationId },
    events: [ConversationReleased],
  },
  { description: "Lets go of a removed conversation." },
) {}
