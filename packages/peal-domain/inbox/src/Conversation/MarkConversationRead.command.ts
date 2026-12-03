import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConsentNeeded } from "./ConsentNeeded.rejection.ts";
import { ConversationId } from "./Conversation.id.ts";
import { ConversationLookup } from "./ConversationLookup.middleware.ts";
import { ConversationNotFound } from "./ConversationNotFound.rejection.ts";

/** A member read the conversation: it waits no more, until someone writes in it again. */
export class ConversationMarkedRead extends Domain.Event("ConversationMarkedRead", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
}) {}

/**
 * Mark a conversation read, in Peal only (never on the platform). One
 * already read since the others last wrote records nothing.
 */
export class MarkConversationRead extends Domain.Command(
  "MarkConversationRead",
  {
    middleware: [Session, Audited, ConversationLookup],
    input: { conversationId: ConversationId },
    events: [ConversationMarkedRead],
    rejects: [MissingPermission, ConsentNeeded, ConversationNotFound],
  },
  {
    description:
      "Marks a conversation read in Peal, until someone writes in it again. Needs messages:read.",
  },
) {}
