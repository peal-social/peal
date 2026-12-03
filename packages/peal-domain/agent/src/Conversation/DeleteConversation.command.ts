import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ConversationId } from "./Conversation.id.ts";
import { ConversationNotFound } from "./ConversationNotFound.rejection.ts";
import { Summary } from "./Summary.ts";

/** Its author deleted a conversation: it is removed next, its session and its messages with it. */
export class ConversationDeleted extends Domain.Event("ConversationDeleted", {}) {}

/** Delete one of one's conversations, at once and for good. The person alone, in their own session. */
export class DeleteConversation extends Domain.Command(
  "DeleteConversation",
  {
    middleware: [Session, Audited],
    input: { conversationId: ConversationId },
    events: [ConversationDeleted],
    rejects: [MissingPermission, PersonRequired, ConversationNotFound],
    reply: Summary,
  },
  {
    description:
      "Deletes one of your conversations, its messages and the agent's transcript. Needs assistant:use, in your own session.",
  },
) {}
