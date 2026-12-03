import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConversationId } from "./Conversation.id.ts";
import { Summary } from "./Summary.ts";

/** A person started a conversation with the agent, in a workspace. */
export class ConversationStarted extends Domain.Event("ConversationStarted", {
  workspaceId: WorkspaceId,
  userId: UserId,
}) {}

/**
 * Start a conversation, empty: it is in no list until its first message,
 * and goes a day later if none comes. Only a person in their own session:
 * an API key, an application or staff acting as them get PersonRequired.
 * Starting one started already does nothing.
 */
export class StartConversation extends Domain.Command(
  "StartConversation",
  {
    middleware: [Session, Audited],
    input: { conversationId: ConversationId, workspaceId: WorkspaceId },
    events: [ConversationStarted],
    rejects: [MissingPermission, PersonRequired],
    reply: Summary,
  },
  {
    description: "Starts a conversation with the agent. Needs assistant:use, in your own session.",
  },
) {}
